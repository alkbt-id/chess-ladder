"""The page alone, for GitHub Pages: no Mac behind it. Output: build/pages, ready to publish as a static site.

    uv run python scripts/build_pages.py            build
    uv run python scripts/build_pages.py --deploy   build, commit and push build/pages (the clone of the public
                                                    repository alkbt-id/chess-ladder, https://alkbt-id.github.io/chess-ladder/)

The games and the ratings live in the browser, Maia3 and Stockfish run in the page (ladder/web/local). Needs the
net as an ONNX file in the data folder: `uv run --group export python scripts/export_onnx.py` (maia3-23m).
build/pages keeps its .git: everything else in it is replaced on every build.
"""

import datetime
import json
import shutil
import subprocess
import sys
from pathlib import Path

ROOT = Path(__file__).resolve().parent.parent
sys.path.insert(0, str(ROOT))

from ladder import config  # noqa: E402

WEB = ROOT / "ladder" / "web"
OUT = ROOT / "build" / "pages"
MODEL = config.HOME / "web" / "maia3-23m.onnx"
PART = 90_000_000  # GitHub keeps files under 100 MB
FILES = ["app.js", "app.css", "favicon.png", "apple-touch-icon.png", "icon.png"]
FOLDERS = ["local", "vendor/chessground", "vendor/ort-1.31.1", "vendor/stockfish-19"]
VENDOR = ["chess.js", "chessground.base.css", "board.lichess-brown.css", "pieces.merida.css", "NOTICE.md"]
TOOLS = ["scripts/export_onnx.py", "scripts/build_pages.py"]  # how the page's files are made, for whoever asks

SERVICE_WORKER = """// Offline from the home screen: the page's own files come from the network when there is one and from the cache
// when not; the engines, which never change under their versioned folders, straight from the cache. The net is
// cached by the page itself (local/backend.js), so the worker leaves it alone.
const cacheName = 'chess-ladder-page-v1';
self.addEventListener('install', () => self.skipWaiting());
self.addEventListener('activate', (event) => event.waitUntil(self.clients.claim()));
self.addEventListener('fetch', (event) => {
  const url = new URL(event.request.url);
  if (event.request.method !== 'GET' || url.origin !== location.origin || url.pathname.includes('/model/')) return;
  event.respondWith((async () => {
    const cache = await caches.open(cacheName);
    if (url.pathname.includes('/vendor/ort-') || url.pathname.includes('/vendor/stockfish-')) {
      const hit = await cache.match(event.request);
      if (hit) return hit;
    }
    try {
      // GitHub Pages lets browsers keep files for 10 minutes; asking again gets an update at once.
      const response = await fetch(event.request, { cache: 'no-cache' });
      if (response.ok) await cache.put(event.request, response.clone());
      return response;
    } catch (error) {
      const hit = await cache.match(event.request, { ignoreSearch: true });
      if (hit) return hit;
      throw error;
    }
  })());
});
"""

MANIFEST = {
    "name": "Шахматная лестница", "short_name": "Лестница",
    "description": "Шахматы с ботом твоего уровня или с сильнейшим ботом, который даёт фору",
    "lang": "ru", "start_url": "./", "scope": "./", "display": "standalone",
    "background_color": "#1f1f1f", "theme_color": "#1f1f1f",
    "icons": [{"src": "icon.png", "sizes": "512x512", "type": "image/png", "purpose": "any"}],
}

README = """# Шахматная лестница

Шахматы с ботом, который по силе равен тебе, в двух режимах: победа поднимает рейтинг, поражение опускает.
Страница целиком работает в браузере, рейтинг и партии хранятся только в нём: <https://alkbt-id.github.io/chess-ladder/>

- «На равных»: [Maia3](https://github.com/CSSLab/maia3) (CSSLab, AGPL-3.0) ходит так, как ходят игроки твоего
  рейтинга на Lichess. Модель на 23 млн параметров, переведённая в ONNX (`tools/export_onnx.py`) и запущенная через
  [onnxruntime-web](https://www.npmjs.com/package/onnxruntime-web) 1.31.1 (MIT).
- «С форой»: Stockfish 19 в полную силу, но без части фигур —
  [Stockfish.js](https://github.com/nmrugg/stockfish.js) 19.0.1 (GPL-3.0), однопоточная сборка lite.
  Сила каждой форы измерена заранее партиями против Maia (`calibration.json`).

Правила — [chess.js](https://github.com/jhlywa/chess.js) (BSD-2-Clause), доска —
[chessground](https://github.com/lichess-org/chessground) (GPL-3.0). Звуки страница делает сама. Здесь только готовая страница, собранная
`tools/build_pages.py` из проекта «Шахматная лестница» (<https://github.com/alkbt-id/chess-ladder-src>); её код —
`app.js` и `local/`. Лицензия GPL-3.0 (`LICENSE`).
"""


def run(*command: str) -> str:
    return subprocess.run(command, cwd=OUT, check=True, capture_output=True, text=True).stdout.strip()


def build() -> str:
    if not MODEL.exists():
        sys.exit(f"no net: {MODEL} — uv run --group export python scripts/export_onnx.py")
    OUT.mkdir(parents=True, exist_ok=True)
    for entry in OUT.iterdir():
        if entry.name != ".git":
            shutil.rmtree(entry) if entry.is_dir() else entry.unlink()
    for name in FILES:
        shutil.copy(WEB / name, OUT / name)
    for name in FOLDERS:
        shutil.copytree(WEB / name, OUT / name)
    for name in VENDOR:
        shutil.copy(WEB / "vendor" / name, OUT / "vendor" / name)
    (OUT / "tools").mkdir()
    for name in TOOLS:
        shutil.copy(ROOT / name, OUT / "tools" / Path(name).name)
    shutil.copy(ROOT / "ladder" / "calibration.json", OUT / "calibration.json")
    shutil.copy(ROOT / "LICENSE", OUT / "LICENSE")

    # the net in parts with their exact sizes: GitHub Pages sends files gzipped, so Content-Length is not the size
    data = MODEL.read_bytes()
    (OUT / "model").mkdir()
    parts = []
    for index, start in enumerate(range(0, len(data), PART)):
        chunk = data[start:start + PART]
        path = f"model/{MODEL.stem}.onnx.{index}"
        (OUT / path).write_bytes(chunk)
        parts.append({"path": path, "size": len(chunk)})
    (OUT / "model" / f"{MODEL.stem}.json").write_text(json.dumps({"parts": parts, "size": len(data)}))

    version = datetime.datetime.now().strftime("%Y-%m-%d %H:%M")
    stamp = datetime.datetime.now().strftime("%Y%m%d%H%M")
    html = (WEB / "index.html").read_text()
    changes = [
        ('<html lang="ru">', '<html lang="ru" data-mode="local">'),
        ('<meta charset="utf-8">', f'<meta charset="utf-8">\n<meta name="ladder-version" content="{version}">'),
        ('<link rel="icon"', '<link rel="manifest" href="manifest.webmanifest">\n<link rel="icon"'),
        ("</body>", "<script>if ('serviceWorker' in navigator) navigator.serviceWorker.register('sw.js');</script>\n</body>"),
    ]
    for old, new in changes:
        if old not in html:
            sys.exit(f"index.html: {old!r} not found")
        html = html.replace(old, new, 1)
    html = html.replace("/static/", "")
    for name in ("app.css", "app.js"):
        head, _, tail = html.partition(f"{name}?v=")
        html = f"{head}{name}?v={stamp}{tail.lstrip('0123456789')}"
    (OUT / "index.html").write_text(html)
    (OUT / "sw.js").write_text(SERVICE_WORKER)
    (OUT / "manifest.webmanifest").write_text(json.dumps(MANIFEST, ensure_ascii=False, indent=2) + "\n")
    (OUT / ".nojekyll").write_text("")
    (OUT / "README.md").write_text(README)
    size = sum(path.stat().st_size for path in OUT.rglob("*") if path.is_file() and ".git" not in path.parts)
    print(f"built: {OUT}, version {version}, {size / 1e6:.0f} MB")
    return version


def main() -> None:
    version = build()
    if "--deploy" in sys.argv:
        if not (OUT / ".git").exists():
            sys.exit(f"{OUT} is not a clone of the pages repository yet")
        run("git", "add", "-A")
        if not run("git", "status", "--porcelain"):
            print("nothing new to publish")
            return
        run("git", "commit", "-m", f"The page of {version}")
        run("git", "push")
        print("published:", run("git", "log", "--oneline", "-1"))


if __name__ == "__main__":
    main()
