// The page without the Mac (GitHub Pages, <html data-mode="local">): the same calls app.js makes to the Mac's
// server (ladder/server.py), answered here — the games in this browser's storage (./game.js), Maia3 run by
// onnxruntime-web and Stockfish in a Worker. The recipe for the net is the go ladder's: WebAssembly on one thread
// (a static host cannot turn on cross-origin isolation), no graph optimisation (it would unfold the float16 weights
// and triple the memory), the file kept in the Cache API after the first download.
import { createGames, browserStore } from "./game.js";
import * as scale from "./scale.js";
import { createMaia, ortRunner } from "./maia.js";
import { createStockfish, workerEngine } from "./stockfish.js";
import { createLevelBot, createOddsBot } from "./bots.js";

const base = new URL("../", import.meta.url); // the page's folder
const ORT = "vendor/ort-1.31.1/";
const MODEL_INDEX = "model/maia3-23m.json"; // the parts of the net with their exact sizes (scripts/build_pages.py)
const MODEL_CACHE = "chess-ladder-model-v1";
const STOCKFISH = "vendor/stockfish-19/stockfish-19-lite-single.js";
// set while the net loads: if the page dies on the way (a phone short of memory), the next start waits for a move
const LOADING = "chess-ladder-loading";
const flag = {
  get() { try { return localStorage.getItem(LOADING) === "1"; } catch { return false; } },
  set(on) { try { if (on) localStorage.setItem(LOADING, "1"); else localStorage.removeItem(LOADING); } catch { /* fine */ } },
};

/** The net's bytes: from the cache after the first time, otherwise downloaded with progress. */
async function modelBytes(onProgress) {
  let cache = null;
  try { cache = await caches.open(MODEL_CACHE); } catch { /* no Cache API: download each time */ }
  const url = (path) => new URL(path, base).href;
  let index = await cache?.match(url(MODEL_INDEX));
  if (!index) {
    index = await fetch(url(MODEL_INDEX), { cache: "no-cache" });
    if (!index.ok) throw new Error(`бот не скачался (${index.status})`);
    await cache?.put(url(MODEL_INDEX), index.clone());
  }
  const { parts, size } = await index.json();
  const bytes = new Uint8Array(size); // one buffer of the exact size and no other copy: a phone has little to spare
  let loaded = 0;
  for (const { path } of parts) {
    let response = await cache?.match(url(path));
    if (!response) {
      response = await fetch(url(path));
      if (!response.ok) throw new Error(`бот не скачался (${response.status})`);
      if (cache) { // straight into the cache and read back from there: a clone would hold the part in memory twice
        await cache.put(url(path), response);
        response = await cache.match(url(path));
      }
    }
    const reader = response.body.getReader();
    for (;;) {
      const { done, value } = await reader.read();
      if (done) break;
      if (loaded + value.length > size) throw new Error("бот повреждён: файл больше, чем должен быть");
      bytes.set(value, loaded);
      loaded += value.length;
      onProgress({ loaded, total: size });
    }
  }
  if (loaded !== size) throw new Error("бот повреждён: файл меньше, чем должен быть");
  return bytes;
}

/** `onProgress(null | {loaded, total} | {preparing: true})` follows the first load of the net. */
export async function createBackend(onProgress = () => {}) {
  const calibration = await fetch(new URL("calibration.json", base), { cache: "no-cache" });
  if (!calibration.ok) throw new Error(`шкала не скачалась (${calibration.status})`);
  scale.setCalibration(await calibration.json());

  let loading = null;
  let loaded = false;
  const load = () => (loading ??= (async () => {
    flag.set(true);
    const ort = await import(new URL(`${ORT}ort.wasm.min.mjs`, base).href);
    ort.env.wasm.wasmPaths = new URL(ORT, base).href;
    ort.env.wasm.numThreads = 1;
    const bytes = await modelBytes(onProgress);
    onProgress({ preparing: true });
    const session = await ort.InferenceSession.create(bytes, {
      executionProviders: ["wasm"], graphOptimizationLevel: "disabled", enableCpuMemArena: false, enableMemPattern: false,
    });
    loaded = true;
    flag.set(false);
    onProgress(null);
    return createMaia(ortRunner(ort, session));
  })().catch((error) => {
    loading = null;
    flag.set(false);
    onProgress(null);
    throw error;
  }));
  const maia = { evaluate: async (items) => (await load()).evaluate(items) };
  const stockfish = createStockfish(workerEngine(new URL(STOCKFISH, base).href));
  const games = createGames({
    store: browserStore, ready: () => loaded,
    bots: { level: createLevelBot(maia, stockfish), odds: createOddsBot(maia, stockfish) },
  });
  // the net loads while you look at the board — unless the last load never finished
  if (!flag.get()) load().catch(() => { /* the first bot move reports it */ });

  const routes = {
    "/api/state": () => games.view(),
    "/api/mode": (body) => games.choose(body.mode),
    "/api/new": (body) => games.new(body.mode),
    "/api/move": (body) => games.move(body.mode, body.game, body.uci),
    "/api/bot": (body) => games.bot(body.mode, body.game),
    "/api/undo": (body) => games.undo(body.mode, body.game),
    "/api/resign": (body) => games.resign(body.mode, body.game),
    "/api/games": (body) => games.history(body.mode),
    "/api/delete": (body) => games.delete(body.mode, body.game),
    "/api/save": (body) => ({ file: games.pgn(body.mode, body.game ?? null) }),
  };
  return {
    /** The same paths and bodies as the Mac's server; a GET's query stands in for the body. */
    async call(path, body) {
      const url = new URL(path, "http://page/");
      const route = routes[url.pathname];
      if (!route) throw new Error(`нет такого запроса: ${url.pathname}`);
      return route(body ?? Object.fromEntries(url.searchParams));
    },
  };
}
