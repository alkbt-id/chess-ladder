// «Шахматная лестница»: the page. The server holds the games and the rules (ladder/game.py); every answer is the
// whole screen (`view`), and the page draws whatever comes back: the board, the two name rows, the panel.
import { Chessground } from "./vendor/chessground/chessground.min.js";

const $ = (selector) => document.querySelector(selector);
const MODE_NAME = { level: "На равных", odds: "С форой" };
const BOT_PAUSE = 600; // ms: Maia answers in 40 ms, a move that snaps back at once is hard to follow

let V = null; // the screen as the server last gave it
let thinking = ""; // the id of the game the bot is thinking in
let note = ""; // what went wrong, shown in the panel
let screen = "game"; // "game" | "games"
let games = []; // the list on the «Партии» screen
let resignAsked = false;
let deleteAsked = ""; // the id of the game whose «Удалить» was pressed once
let saved = ""; // the name of the file just saved

// ---------- the server, or the page on its own ----------
// <html data-mode="local"> (the build for GitHub Pages, scripts/build_pages.py): no Mac behind the page, the same
// calls are answered in the browser (local/backend.js).
const LOCAL = document.documentElement.dataset.mode === "local";
let backend = null;
let download = null; // the first load of the bot in the page: {loaded, total} | {preparing: true} | null

function localBackend() {
  backend ??= import("./local/backend.js").then(({ createBackend }) => createBackend((progress) => {
    download = progress;
    if (V) drawStatus();
  }));
  return backend;
}

async function call(path, body) {
  if (LOCAL) return (await localBackend()).call(path, body);
  const response = await fetch(path, body
    ? { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(body) }
    : undefined);
  const data = await response.json();
  if (!response.ok) throw new Error(data.error || response.statusText);
  return data;
}
const pause = (ms) => new Promise((resolve) => setTimeout(resolve, ms));
const here = () => ({ mode: V.mode, game: V.game.id });

// ---------- sounds ----------
// The Mac's app: Lichess "standard", which is not free to publish (scripts/fetch_sounds.sh fetches it; silent
// without). The page on its own makes its sounds itself (local/sound.js): a short dull knock with the same
// character, and two soft notes at the end of a game.
// The handling is the go ladder's, learnt on the iPhone: Safari keeps sound off until the player touches the page,
// and leaves it mute after the page has slept in the background (most of all from the Home Screen) — its clock then
// stands still. So every touch wakes the sound, and a dead one is replaced inside that touch.
const SOUND_DIR = "/static/vendor/sound/";
const SOUND_NAMES = LOCAL ? ["Move", "Capture", "Victory", "Defeat", "Draw"] : ["Move", "Capture", "GenericNotify"];
const END_SOUND = { win: "Victory", loss: "Defeat", draw: "Draw" };
const LATE = 250; // ms: a sound that could not start by then is dropped — late, it comes on the wrong move
const soundFiles = {}; // name → the file's bytes, fetched once
let soundsAsked = false;
let audio = null;
let buffers = {}; // name → the sound decoded for this AudioContext
let lastLook = null; // wall time and sound time at the last look

function fetchSounds() {
  if (soundsAsked || LOCAL) return; // the page on its own has no files: it draws its sounds
  soundsAsked = true;
  for (const name of SOUND_NAMES) {
    fetch(`${SOUND_DIR}${name}.mp3`).then((r) => (r.ok ? r.arrayBuffer() : null))
      .then((bytes) => { if (bytes) { soundFiles[name] = bytes; decode(name); } }).catch(() => {});
  }
}
function decode(name) {
  if (!audio || buffers[name]) return;
  const context = audio;
  const keep = (buffer) => { if (audio === context) buffers[name] = buffer; };
  if (LOCAL) {
    import("./local/sound.js").then((sound) => sound.render(name, context.sampleRate)).then(keep).catch(() => {});
  } else if (soundFiles[name]) {
    context.decodeAudioData(soundFiles[name].slice(0)).then(keep).catch(() => {});
  }
}
function dropSound() {
  audio?.close().catch(() => {});
  audio = null;
  buffers = {};
  lastLook = null;
}
function soundIsDead() {
  if (audio.state === "interrupted" || audio.state === "closed") return true;
  if (audio.state !== "running" || !lastLook) return false;
  const wall = (performance.now() - lastLook.wall) / 1000;
  return wall > 0.2 && audio.currentTime - lastLook.sound < wall / 4;
}
function wakeSound() {
  if (!window.AudioContext) return;
  fetchSounds();
  if (audio && soundIsDead()) dropSound();
  if (!audio) {
    audio = new AudioContext();
    for (const name of SOUND_NAMES) decode(name);
  }
  if (audio.state !== "running") audio.resume().catch(() => {});
  lastLook = { wall: performance.now(), sound: audio.currentTime };
}
function strike(name) {
  if (!buffers[name]) return;
  const source = audio.createBufferSource();
  source.buffer = buffers[name];
  source.connect(audio.destination);
  source.start();
}
function play(name) {
  if (!audio) return; // no touch yet: the browser would not sound anyway
  if (audio.state === "running") { strike(name); return; }
  const asked = performance.now();
  const context = audio;
  context.resume().then(() => {
    if (audio === context && context.state === "running" && performance.now() - asked < LATE) strike(name);
  }, () => {});
}
for (const type of ["pointerdown", "pointerup", "keydown"]) document.addEventListener(type, wakeSound, true);
document.addEventListener("visibilitychange", () => { if (document.visibilityState === "hidden") dropSound(); });
navigator.mediaDevices?.addEventListener?.("devicechange", dropSound);

// ---------- the board ----------
const cg = Chessground($("#board"), {
  coordinates: true,
  animation: { enabled: true, duration: 200 },
  movable: { free: false, color: undefined, showDests: true, events: { after: userMove } },
  premovable: { enabled: false },
  highlight: { lastMove: true, check: true },
  drawable: { enabled: true, visible: true },
});

// chessground remembers where the board is on the screen and measures again only when the page scrolls or the
// window or the board changes size. The board also moves without any of that: on the iPhone's Home Screen the header
// grows by the status bar's height after the first measure, and the finger then landed a square off the piece.
// So the board is measured again at every press, before chessground handles it.
for (const type of ["mousedown", "touchstart"]) {
  $("#board").addEventListener(type, () => cg.state.dom.bounds.clear(), { capture: true, passive: true });
}

function drawBoard() {
  const g = V.game;
  closePromotion();
  cg.set({
    fen: g.fen, orientation: g.color, turnColor: g.turn, lastMove: g.last || undefined, check: g.check,
    movable: { color: g.your_turn ? g.color : undefined, dests: new Map(Object.entries(g.dests)) },
  });
}

// promotion: the user picks the piece, as on Lichess — four pieces over the board from the promotion square
// towards the middle; a click elsewhere takes the move back
const PROMO_ROLE = { q: "queen", n: "knight", r: "rook", b: "bishop" };
const PROMO_NAME = { q: "Ферзь", n: "Конь", r: "Ладья", b: "Слон" };
let promo = null;
function choosePromotion(dest, color) {
  closePromotion();
  return new Promise((resolve) => {
    const white = cg.state.orientation === "white";
    const file = dest.charCodeAt(0) - 97, rank = Number(dest[1]) - 1;
    const col = white ? file : 7 - file;
    const row = white ? 7 - rank : rank; // 0 = the top edge of the board
    const dir = row === 0 ? 1 : -1;
    const box = el("div", "promo cg-wrap");
    ["q", "n", "r", "b"].forEach((letter, index) => {
      const square = el("button", "promo-sq");
      square.type = "button";
      square.dataset.p = letter;
      square.title = PROMO_NAME[letter];
      square.style.left = `${col * 12.5}%`;
      square.style.top = `${(row + dir * index) * 12.5}%`;
      square.append(el("piece", `${PROMO_ROLE[letter]} ${color}`));
      box.append(square);
    });
    const done = (value) => { box.remove(); if (promo?.box === box) promo = null; resolve(value); };
    box.addEventListener("click", (event) => { const b = event.target.closest("[data-p]"); done(b ? b.dataset.p : null); });
    $("#board-wrap").append(box);
    promo = { box, done };
  });
}
function closePromotion() { promo?.done(null); }

async function userMove(orig, dest) {
  const g = V.game;
  let uci = orig + dest;
  const piece = cg.state.pieces.get(dest);
  if (piece?.role === "pawn" && (dest[1] === "8" || dest[1] === "1")) {
    const letter = await choosePromotion(dest, g.color);
    if (!letter) { drawBoard(); return; }
    uci += letter;
  }
  note = "";
  resignAsked = false;
  cg.set({ movable: { color: undefined } });
  try {
    show(await call("/api/move", { mode: g.mode, game: g.id, uci }));
  } catch (error) {
    await refresh(error.message);
  }
}

// ---------- the flow ----------
function show(view) {
  const before = V?.game;
  V = view;
  const g = view.game;
  if (before && before.id === g.id && g.san.length > before.san.length) play(g.san.at(-1).includes("x") ? "Capture" : "Move");
  if (before && before.id === g.id && before.status === "play" && g.status === "over") play(LOCAL ? END_SOUND[g.end.result] : "GenericNotify");
  if (!before || before.id !== g.id) resignAsked = false;
  render();
  if (g.bot_turn) botTurn();
}

async function botTurn() {
  const { id, mode } = V.game;
  if (thinking === id) return;
  thinking = id;
  render();
  const started = performance.now();
  try {
    const view = await call("/api/bot", { mode, game: id });
    await pause(Math.max(0, BOT_PAUSE - (performance.now() - started)));
    if (thinking === id) thinking = "";
    show(view);
  } catch (error) {
    if (thinking === id) thinking = "";
    note = error.message;
    render();
  }
}

/** The screen from the server again: another screen may have moved, or a request failed. */
async function refresh(problem = "") {
  try {
    note = problem;
    show(await call("/api/state"));
  } catch (error) {
    note = error.message;
    if (V) render();
  }
}

async function act(path, body = here()) {
  note = "";
  try { show(await call(path, body)); } catch (error) { await refresh(error.message); }
}

function chooseMode(mode) {
  if (mode === V.mode && screen === "game") return;
  screen = "game";
  saved = "";
  act("/api/mode", { mode });
}

function resign() {
  if (!resignAsked) { resignAsked = true; render(); return; }
  resignAsked = false;
  act("/api/resign");
}

async function openGames() {
  screen = "games";
  deleteAsked = "";
  saved = "";
  try { games = await call(`/api/games?mode=${V.mode}`); } catch (error) { note = error.message; }
  render();
}

async function saveGame(id) {
  try {
    const answer = await call("/api/save", id ? { mode: V.mode, game: id } : { mode: V.mode });
    if (answer.file) saveFile(answer.file.name, answer.file.text); // the page on its own
    else if (answer.download) location.href = answer.download; // a browser: the file comes as a download
    else saved = `В «Загрузках»: ${answer.saved}`;
  } catch (error) { note = error.message; }
  render();
}

/** Saves a file from the page: a phone gets the share sheet («Сохранить в Файлы»), elsewhere it downloads. */
function saveFile(name, text) {
  const file = new File([text], name, { type: "application/x-chess-pgn" });
  if (matchMedia("(pointer: coarse)").matches && navigator.canShare?.({ files: [file] })) {
    navigator.share({ files: [file] }).catch(() => { /* closed without saving */ });
    return;
  }
  const url = URL.createObjectURL(file);
  const link = Object.assign(document.createElement("a"), { href: url, download: name });
  document.body.append(link);
  link.click();
  link.remove();
  setTimeout(() => URL.revokeObjectURL(url), 60_000);
}

async function deleteGame(id) {
  if (deleteAsked !== id) { deleteAsked = id; render(); return; }
  deleteAsked = "";
  try {
    games = await call("/api/delete", { mode: V.mode, game: id });
    V = await call("/api/state");
  } catch (error) { note = error.message; }
  render();
}

// ---------- drawing ----------
function el(tag, className = "", text = null) {
  const node = document.createElement(tag);
  if (className) node.className = className;
  if (text !== null) node.textContent = text;
  return node;
}
function button(label, className, action, disabled = false) {
  const node = el("button", className, label);
  node.type = "button";
  node.disabled = disabled;
  node.addEventListener("click", action);
  return node;
}
const plural = (n, one, few, many) => {
  const tens = n % 100, units = n % 10;
  if (tens >= 11 && tens <= 14) return many;
  return units === 1 ? one : units >= 2 && units <= 4 ? few : many;
};
const VERDICT = { win: "Победа", loss: "Поражение", draw: "Ничья" };
const HOW = {
  mate: "мат", resign: "ты сдался", stalemate: "пат", repetition: "позиция повторилась трижды",
  fifty: "50 ходов без взятия и хода пешкой", material: "мат поставить нечем",
};
const COLOR = { white: "белыми", black: "чёрными" };

function drawModes() {
  const row = $("#modes");
  row.replaceChildren();
  for (const mode of Object.keys(MODE_NAME)) {
    const chosen = mode === V.mode;
    const node = button("", chosen ? "mode chosen" : "mode", () => chooseMode(mode));
    node.append(el("span", "", MODE_NAME[mode]), el("b", "", String(V.modes[mode].rating)));
    node.setAttribute("aria-pressed", String(chosen));
    row.append(node);
  }
}

// The material balance next to each name, as on Lichess: the pieces a side has more of than the other, and by how
// many pawns it is ahead. Counted on the board, so in «С форой» you start ahead by the odds.
const ROLE = { p: "pawn", n: "knight", b: "bishop", r: "rook", q: "queen" };
const VALUE = { p: 1, n: 3, b: 3, r: 5, q: 9 };
function material(fen, color) {
  const count = { white: { p: 0, n: 0, b: 0, r: 0, q: 0 }, black: { p: 0, n: 0, b: 0, r: 0, q: 0 } };
  for (const ch of fen.split(" ")[0]) {
    const type = ch.toLowerCase();
    if (type in VALUE) count[ch === type ? "black" : "white"][type] += 1;
  }
  const other = color === "white" ? "black" : "white";
  const box = el("span", "mat cg-wrap");
  let score = 0;
  for (const type of ["q", "r", "b", "n", "p"]) {
    const more = count[color][type] - count[other][type];
    score += VALUE[type] * more;
    if (more <= 0) continue;
    const group = el("span", "grp");
    for (let i = 0; i < more; i += 1) group.append(el("piece", `${ROLE[type]} ${color}`));
    box.append(group);
  }
  if (score > 0) box.append(el("span", "adv", `+${score}`));
  return box;
}

function drawPlayers() {
  const g = V.game;
  const botColor = g.color === "white" ? "black" : "white";
  const waiting = g.bot_turn;
  const bot = $("#bot-row");
  const [botTitle, ...rest] = g.bot.split(" ");
  bot.replaceChildren(el("span", `dot ${botColor}`), el("span", "name", g.mode === "level" ? g.bot : botTitle));
  if (g.mode === "odds") bot.append(el("span", "what", rest.join(" ")));
  bot.append(material(g.fen, botColor));
  if (waiting) bot.append(el("span", "turn now", V.bot_ready ? "думает…" : "загружается…"));
  const you = $("#you-row");
  you.replaceChildren(el("span", `dot ${g.color}`), el("span", "name", "Ты"), material(g.fen, g.color));
  if (g.your_turn) you.append(el("span", "turn now", "твой ход"));
}

const megabytes = (bytes) => Math.round(bytes / 1e6);
function loadingText() {
  if (!LOCAL) return "Загружаю бота: 316 МБ, только в первый раз…";
  if (download?.preparing) return "Готовлю бота…";
  if (download?.total) return `Загружаю бота: ${megabytes(download.loaded)} из ${megabytes(download.total)} МБ, только в первый раз`;
  return "Загружаю бота…";
}

function statusLine() {
  const g = V.game;
  if (g.status === "over") return null;
  if (g.bot_turn) return el("p", "status wait", V.bot_ready ? "Бот думает…" : loadingText());
  return el("p", "status", g.check ? "Шах. Твой ход" : "Твой ход");
}

/** Only the status line again: the bot's download moves while nothing else on the screen does. */
function drawStatus() {
  const old = $("#panel .status");
  const now = screen === "game" ? statusLine() : null;
  if (old && now) old.replaceWith(now);
}

function movesList() {
  const g = V.game;
  const box = el("div", "moves");
  if (!g.san.length) {
    box.append(el("span", "empty", `Ты играешь ${COLOR[g.color]}.`));
    return box;
  }
  g.san.forEach((san, index) => {
    if (index % 2 === 0) box.append(el("span", "n", `${index / 2 + 1}.`));
    box.append(el("span", index === g.san.length - 1 ? "m last" : "m", san));
  });
  return box;
}

function resultBlock() {
  const { end, rating } = V.game;
  const block = el("section", `result ${end.result}`);
  block.append(el("h2", "", VERDICT[end.result]), el("p", "", HOW[end.how][0].toUpperCase() + HOW[end.how].slice(1)));
  block.append(el("p", "change", end.rating === rating ? `Рейтинг остался ${rating}` : `Рейтинг: ${rating} → ${end.rating}`));
  return block;
}

function aboutLine() {
  const g = V.game;
  if (g.mode === "level") return `${g.bot} ходит так, как ходят игроки с рейтингом ${g.bot.split(" ")[1]} на Lichess.`;
  return `Stockfish в полную силу, но ${g.odds_text}: с такой форой он равен Maia ${g.rating}.`;
}

function gamePanel() {
  const g = V.game;
  const mode = V.modes[V.mode];
  const head = el("div", "rank");
  const number = el("div");
  number.append(el("div", "number", String(mode.rating)), el("div", "label", `рейтинг · ${MODE_NAME[V.mode].toLowerCase()}`));
  head.append(number);
  // the status and, beside it, the way to the games played (on a phone the rating above is hidden: it is in the tabs)
  const row = el("div", "status-row");
  row.append(statusLine() ?? el("span", "status"));
  if (mode.games) row.append(button(`Партии (${mode.games})`, "link", openGames));
  const nodes = [head, el("p", "about", aboutLine()), row];
  if (note) {
    const problem = el("p", "note", note + " ");
    if (g.bot_turn && !thinking) problem.append(button("Повторить", "link", botTurn));
    nodes.push(problem);
  }
  nodes.push(movesList());
  if (g.status === "over") {
    nodes.push(resultBlock(), button("Новая партия", "btn primary big", () => act("/api/new", { mode: V.mode })));
  } else {
    const actions = el("div", "actions");
    actions.append(
      button("Ход назад", "btn", () => act("/api/undo"), !g.can_undo),
      button(resignAsked ? "Точно сдаться?" : "Сдаться", resignAsked ? "btn danger" : "btn", resign),
    );
    nodes.push(actions);
  }
  return nodes;
}

function gameRow(entry) {
  const row = el("div", "game");
  const top = el("div", "line");
  const verdict = el("span", `verdict ${entry.result}`, VERDICT[entry.result]);
  const how = el("span", "meta", HOW[entry.how]);
  const left = el("span");
  left.append(verdict, " ", how);
  const date = new Date(entry.date).toLocaleString("ru-RU", { day: "numeric", month: "short", hour: "2-digit", minute: "2-digit" });
  top.append(left, el("span", "meta", date));
  const change = entry.rating_after === entry.rating ? String(entry.rating) : `${entry.rating} → ${entry.rating_after}`;
  const parts = [COLOR[entry.color], change, `${entry.moves} ${plural(entry.moves, "ход", "хода", "ходов")}`];
  if (entry.odds_text) parts.splice(1, 0, `бот ${entry.odds_text}`);
  const tools = el("div", "tools");
  const asked = deleteAsked === entry.id;
  tools.append(
    button("Сохранить PGN", "btn small", () => saveGame(entry.id)),
    button(asked ? "Точно удалить?" : "Удалить", asked ? "btn small danger" : "btn small", () => deleteGame(entry.id)),
  );
  row.append(top, el("div", "meta", parts.join(" · ")), tools);
  return row;
}

function gamesPanel() {
  const head = el("div", "games-head");
  head.append(el("h2", "", `Партии · ${MODE_NAME[V.mode].toLowerCase()}`), button("К доске", "link", () => { screen = "game"; render(); }));
  const list = el("div", "games");
  if (games.length) list.append(...games.map(gameRow));
  else list.append(el("p", "about", "Сыгранных партий пока нет."));
  const nodes = [head, list];
  if (note) nodes.push(el("p", "note", note));
  if (saved) nodes.push(el("p", "about", saved));
  if (games.length) nodes.push(button("Сохранить все одним файлом", "btn", () => saveGame(null)));
  return nodes;
}

function render() {
  drawModes();
  drawPlayers();
  drawBoard();
  const panel = $("#panel");
  const scroll = panel.querySelector(".games")?.scrollTop ?? 0;
  panel.replaceChildren(...(screen === "games" ? gamesPanel() : gamePanel()));
  const moves = panel.querySelector(".moves");
  if (moves) moves.scrollTop = moves.scrollHeight;
  const list = panel.querySelector(".games");
  if (list) list.scrollTop = scroll;
}

// another screen (the iPad, the Mac) may have played on: look again when this one comes back
document.addEventListener("visibilitychange", () => { if (!document.hidden && V) refresh(); });
window.addEventListener("focus", () => { if (V && !thinking) refresh(); });
window.addEventListener("resize", () => cg.redrawAll());

refresh();
