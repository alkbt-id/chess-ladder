# Шахматная лестница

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
