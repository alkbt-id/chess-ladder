"""Maia3 as an ONNX file for the web page (scripts/build_pages.py), checked against the PyTorch model.

    uv run --group export python scripts/export_onnx.py [model] [out.onnx]      model: maia3-5m | maia3-23m | maia3-79m

Inputs   tokens   float32 [batch, 64, 96]  the position and the seven before it, as maia3.dataset builds them
         self     int64   [batch]          the rating of the side to move
         oppo     int64   [batch]          the rating of the other side
Outputs  moves    float32 [batch, 4352]    logits over maia3's move list (the side to move seen as White)
         value    float32 [batch, 3]       logits: loss, draw, win for the side to move

The weights are stored as float16 and cast back to float32 inside the graph (half the download and, with graph
optimisation off in the page, a third of the memory; the arithmetic stays float32) — the recipe of the go ladder's
page. The checkpoint is the one the Mac app uses, from the app's data folder (downloaded there when missing).
"""

import sys
from pathlib import Path

import numpy as np
import onnx
import onnxruntime
import torch
from onnx import TensorProto, helper, numpy_helper

sys.path.insert(0, str(Path(__file__).resolve().parent.parent))

from maia3 import uci  # noqa: E402

from ladder import config  # noqa: E402

HISTORY = 8


class Net(torch.nn.Module):
    def __init__(self, model: torch.nn.Module) -> None:
        super().__init__()
        self.model = model

    def forward(self, tokens, own, other):
        moves, value, _ = self.model(tokens, own, other)
        return moves, value


class PlainRMSNorm(torch.nn.Module):
    """torch.nn.RMSNorm written out in plain arithmetic: the ONNX exporter has no rms_norm of its own."""

    def __init__(self, norm: torch.nn.RMSNorm) -> None:
        super().__init__()
        self.weight = norm.weight
        self.eps = norm.eps if norm.eps is not None else torch.finfo(torch.float32).eps

    def forward(self, x):
        out = x * torch.rsqrt(x.pow(2).mean(dim=-1, keepdim=True) + self.eps)
        return out * self.weight if self.weight is not None else out


def plain_norms(module: torch.nn.Module) -> int:
    count = 0
    for name, child in module.named_children():
        if isinstance(child, torch.nn.RMSNorm):
            setattr(module, name, PlainRMSNorm(child))
            count += 1
        else:
            count += plain_norms(child)
    return count


def halve(model: onnx.ModelProto) -> int:
    """Float32 weights → float16 with a Cast back, in place; the number of weights changed."""
    graph, casts, kept = model.graph, [], []
    for init in graph.initializer:
        array = numpy_helper.to_array(init)
        if array.dtype == np.float32 and array.size >= 64:
            half = init.name + "__f16"
            kept.append(numpy_helper.from_array(array.astype(np.float16), half))
            casts.append(helper.make_node("Cast", [half], [init.name], to=TensorProto.FLOAT, name=init.name + "__cast"))
        else:
            kept.append(init)
    del graph.initializer[:]
    graph.initializer.extend(kept)
    nodes = list(graph.node)
    del graph.node[:]
    graph.node.extend(casts + nodes)
    return len(casts)


def main() -> None:
    name = sys.argv[1] if len(sys.argv) > 1 else "maia3-23m"
    out = Path(sys.argv[2] if len(sys.argv) > 2 else config.HOME / "web" / f"{name}.onnx")
    cfg = uci.parse_args(["--model", name, "--device", "cpu", "--cache-dir", str(config.MAIA)])
    engine = uci.Maia3UCIEngine(cfg)
    engine.ensure_model_loaded()
    net = Net(engine.model).eval()
    assert cfg.history == HISTORY and not cfg.include_time_info

    generator = torch.Generator().manual_seed(1)
    tokens = (torch.rand(3, 64, 12 * HISTORY, generator=generator) < 0.1).float()
    own = torch.tensor([600, 1400, 2300], dtype=torch.long)
    other = torch.tensor([900, 1400, 2600], dtype=torch.long)
    with torch.no_grad():
        want_moves, want_value = net(tokens, own, other)  # the model as maia3 runs it
    plain_norms(net)

    out.parent.mkdir(parents=True, exist_ok=True)
    full = out.with_suffix(".full.onnx")
    torch.onnx.export(net, (tokens, own, other), str(full), input_names=["tokens", "self", "oppo"],
                      output_names=["moves", "value"], opset_version=17, dynamo=False,
                      dynamic_axes={key: {0: "batch"} for key in ("tokens", "self", "oppo", "moves", "value")})
    model = onnx.load(str(full))
    changed = halve(model)
    onnx.checker.check_model(model)
    onnx.save(model, str(out))
    full.unlink()

    options = onnxruntime.SessionOptions()
    options.graph_optimization_level = onnxruntime.GraphOptimizationLevel.ORT_DISABLE_ALL
    session = onnxruntime.InferenceSession(str(out), options, providers=["CPUExecutionProvider"])
    got_moves, got_value = session.run(None, {"tokens": tokens.numpy(), "self": own.numpy(), "oppo": other.numpy()})
    share = lambda logits: torch.softmax(torch.as_tensor(logits), dim=-1)  # noqa: E731
    worst = float((share(got_moves) - share(want_moves)).abs().max())
    worst_value = float((share(got_value) - share(want_value)).abs().max())
    print(f"{out}: {out.stat().st_size / 1e6:.1f} MB, {changed} weights halved; "
          f"largest difference from PyTorch: move share {worst:.5f}, value {worst_value:.5f}")
    if worst > 0.002 or worst_value > 0.002:
        sys.exit("the ONNX file does not answer as the PyTorch model does")


if __name__ == "__main__":
    main()
