// Maia3 in the page: positions in, move probabilities and winning chances out — what ladder/maia_worker.py does on
// the Mac, with the same inputs built here in JavaScript (a port of maia3.dataset and maia3.utils) and the net run
// by onnxruntime-web (scripts/export_onnx.py makes the file). The page runs the 23M model, the Mac the 79M one:
// a third of the size and close in strength — as the level bot, 85 Elo stronger at 1000, 31 at 1400, 42 weaker at
// 1800 (scripts/compare_models.py, 100 games a rating).

export const HISTORY = 8; // the position and the seven before it
export const MIN_SHARE = 0.0005; // moves under this share of the probability are left out, as on the Mac
const FILES = "abcdefgh";
const PIECE = { p: 0, n: 1, b: 2, r: 3, q: 4, k: 5 };

/** maia3's move list: every from–to pair of squares (a1 first), then the promotions from the seventh rank. */
export const MOVES = (() => {
  const name = (index) => FILES[index % 8] + (Math.floor(index / 8) + 1);
  const all = [];
  for (let from = 0; from < 64; from += 1) for (let to = 0; to < 64; to += 1) all.push(name(from) + name(to));
  for (const from of FILES) for (const to of FILES) for (const piece of "qrbn") all.push(`${from}7${to}8${piece}`);
  return all;
})();
const INDEX = new Map(MOVES.map((move, index) => [move, index]));

/** A move as the other colour sees it: the net always looks from the side to move, as if it were White. */
export function mirrorMove(uci) {
  return uci[0] + (9 - Number(uci[1])) + uci[2] + (9 - Number(uci[3])) + uci.slice(4);
}

/** One position as 64 squares × 12 piece planes (own pieces first), seen from the side to move. */
export function boardTokens(fen) {
  const [placement, turn] = fen.split(" ");
  const tokens = new Float32Array(64 * 12);
  const black = turn === "b";
  let rank = 7;
  let file = 0;
  for (const ch of placement) {
    if (ch === "/") { rank -= 1; file = 0; continue; }
    if (ch >= "1" && ch <= "8") { file += Number(ch); continue; }
    const lower = ch.toLowerCase();
    const blackPiece = ch === lower;
    const square = (black ? 7 - rank : rank) * 8 + file;
    const theirs = black ? !blackPiece : blackPiece; // after the turn, the mover's pieces are "white"
    tokens[square * 12 + PIECE[lower] + (theirs ? 6 : 0)] = 1;
    file += 1;
  }
  return tokens;
}

/** The net's input for one position: its last HISTORY positions, oldest first; a short game repeats its first. */
export function historyTokens(fens) {
  const last = fens.slice(-HISTORY);
  const boards = [...Array(HISTORY - last.length).fill(last[0]), ...last].map(boardTokens);
  const tokens = new Float32Array(64 * 12 * HISTORY);
  for (let square = 0; square < 64; square += 1) {
    for (let at = 0; at < HISTORY; at += 1) {
      tokens.set(boards[at].subarray(square * 12, square * 12 + 12), square * 12 * HISTORY + at * 12);
    }
  }
  return tokens;
}

/** Where a legal move sits in the net's answer. */
export function moveIndex(uci, turn) {
  return INDEX.get(turn === "b" ? mirrorMove(uci) : uci);
}

function shares(logits) {
  const top = Math.max(...logits);
  const powers = logits.map((value) => Math.exp(value - top));
  const total = powers.reduce((sum, value) => sum + value, 0);
  return powers.map((value) => value / total);
}

/**
 * `run(feeds)` is the net: {tokens, self, oppo} → {moves, value} as flat arrays (see `ortRunner`).
 * `evaluate(items)`: for every {fens, legal, turn, self, oppo} — the last positions of the game as FENs, the legal
 * moves in UCI, the side to move, its rating and the other side's — {policy: [[uci, share], …likeliest first],
 * wdl: [win, draw, loss]} for the side to move. One batch through the net.
 */
export function createMaia(run) {
  return {
    async evaluate(items) {
      if (!items.length) return [];
      const size = 64 * 12 * HISTORY;
      const tokens = new Float32Array(items.length * size);
      items.forEach((item, index) => tokens.set(historyTokens(item.fens), index * size));
      const clamp = (rating) => Math.max(0, Math.min(2600, Math.round(rating)));
      const { moves, value } = await run({
        batch: items.length, tokens, self: items.map((item) => clamp(item.self)), oppo: items.map((item) => clamp(item.oppo)),
      });
      return items.map((item, index) => {
        const logits = item.legal.map((uci) => moves[index * MOVES.length + moveIndex(uci, item.turn)]);
        const policy = shares(logits).map((share, at) => [item.legal[at], share])
          .filter(([, share]) => share >= MIN_SHARE).sort((a, b) => b[1] - a[1]);
        const [loss, draw, win] = shares(Array.from(value.subarray(index * 3, index * 3 + 3))); // the net's order
        return { policy, wdl: [win, draw, loss] };
      });
    },
  };
}

/** The net behind onnxruntime-web: `ort` is the library, `session` an InferenceSession of the exported file. */
export function ortRunner(ort, session) {
  return async ({ batch, tokens, self, oppo }) => {
    const out = await session.run({
      tokens: new ort.Tensor("float32", tokens, [batch, 64, 12 * HISTORY]),
      self: new ort.Tensor("int64", BigInt64Array.from(self, BigInt), [batch]),
      oppo: new ort.Tensor("int64", BigInt64Array.from(oppo, BigInt), [batch]),
    });
    return { moves: out.moves.data, value: out.value.data };
  };
}
