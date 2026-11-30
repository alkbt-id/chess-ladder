// Stockfish in the page: the single-threaded lite build of Stockfish.js 19 (vendor/stockfish-19), spoken to in UCI.
// The same two questions ladder/engines.Stockfish answers on the Mac. `connect()` gives the engine as
// {post(line), listen(handler), close()}: a Worker in the page (`workerEngine`), a child process in the tests.
import { MATE } from "./bots.js";

const HASH_MB = 32;

export function workerEngine(url) {
  return () => {
    const worker = new Worker(url);
    return {
      post: (line) => worker.postMessage(line),
      listen: (handler) => { worker.onmessage = (event) => handler(String(event.data)); },
      close: () => worker.terminate(),
    };
  };
}

export function createStockfish(connect) {
  let engine = null;
  let current = null; // the request whose lines are being read
  let queue = Promise.resolve();

  function onLine(line) {
    if (!current) return;
    current.lines.push(line);
    if (current.until(line)) {
      const done = current;
      current = null;
      done.resolve(done.lines);
    }
  }

  /** Sends the commands and gives back the engine's lines up to the one `until` accepts; one request at a time. */
  function request(commands, until) {
    const run = () => new Promise((resolve) => {
      current = { lines: [], until, resolve };
      for (const command of commands) engine.post(command);
    });
    queue = queue.then(run, run);
    return queue;
  }

  function start() {
    if (engine) return;
    engine = connect();
    engine.listen(onLine);
    request(["uci"], (line) => line === "uciok");
    request([`setoption name Hash value ${HASH_MB}`, "isready"], (line) => line === "readyok");
  }

  const position = (pos) => `position fen ${pos.start}${pos.moves.length ? ` moves ${pos.moves.join(" ")}` : ""}`;

  /** The last score of every line the engine printed: Map(multipv → [first move, centipawns for the mover]). */
  function read(lines) {
    const found = new Map();
    for (const line of lines) {
      const match = /^info .*?multipv (\d+) .*?score (cp|mate) (-?\d+).*? pv (\S+)/.exec(line);
      if (!match) continue;
      const value = Number(match[3]);
      const score = match[2] === "cp" ? value : value > 0 ? MATE - value : -MATE - value;
      found.set(Number(match[1]), [match[4], score]);
    }
    return found;
  }

  return {
    /** The best `count` moves with their scores in centipawns for the side to move, best first. */
    async lines(pos, nodes, count) {
      start();
      const out = await request([`setoption name MultiPV value ${count}`, position(pos), `go nodes ${Math.round(nodes)}`],
        (line) => line.startsWith("bestmove"));
      const found = read(out);
      if (!found.size) throw new Error("Stockfish не нашёл хода");
      return [...found.keys()].sort((a, b) => a - b).map((key) => found.get(key));
    },

    /** What this move (UCI) is worth to the side to move, in centipawns. */
    async score(pos, move, nodes) {
      start();
      const out = await request(["setoption name MultiPV value 1", position(pos), `go nodes ${Math.round(nodes)} searchmoves ${move}`],
        (line) => line.startsWith("bestmove"));
      const found = read(out).get(1);
      if (!found) throw new Error("Stockfish не оценил ход");
      return found[1];
    },

    close() {
      engine?.close();
      engine = null;
    },
  };
}
