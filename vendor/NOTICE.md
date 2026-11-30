# Vendored for the page without the Mac (ladder/web/local, scripts/build_pages.py)

- `chess.js` — chess.js by Jeff Hlywa, BSD-2-Clause (https://github.com/jhlywa/chess.js): the rules of chess in
  the page. The same file «Шахматный тренер» vendors.
- `ort-1.31.1/` — three files of the npm package `onnxruntime-web@1.31.1` (Microsoft, MIT License):
  `dist/ort.wasm.min.mjs` and the WebAssembly it loads, `dist/ort-wasm-simd-threaded.{mjs,wasm}`. They run Maia3
  in the page. The WebGPU build is left out: it takes about twice the memory.
- `stockfish-19/` — the single-threaded lite build of Stockfish.js 19.0.1 by Nathan Rugg
  (https://github.com/nmrugg/stockfish.js, npm `stockfish@19.0.1`), Stockfish 19 compiled to WebAssembly,
  GPL-3.0 (`Copying.txt`). A static host cannot turn on cross-origin isolation, so the page runs on one thread.
- `chessground/`, `chessground.base.css`, `board.lichess-brown.css`, `pieces.merida.css` — the board of Lichess,
  GPL-3.0 (https://github.com/lichess-org/chessground).
- `sound-sfx/` — five sounds of Lichess's "sfx" set by Enigmahack (https://github.com/lichess-org/lila,
  `public/sound/sfx`), AGPLv3+ by lila's COPYING.md: the page's sounds. (`sound/` is Lichess's "standard" set for
  the Mac's app, which lila lists as non-free: it is fetched by `scripts/fetch_sounds.sh` and stays out of git and
  out of the page.)

