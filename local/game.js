// The games in the page — ladder/game.py for the browser: two modes, each with its own rating, its own game in
// progress and its own list of games played; the same screen (`view`) comes back from every call, so the page
// (app.js) draws the Mac's answers and these alike. The state lives in this browser (`store`), not on the Mac.
import { Position, START } from "./rules.js";
import * as odds from "./odds.js";
import * as scale from "./scale.js";

export const MODES = ["level", "odds"];

/** An ISO date as this place's clock shows it: 2026-11-30T11:13:28. */
function localStamp(iso) {
  const date = new Date(iso);
  const two = (value) => String(value).padStart(2, "0");
  return `${date.getFullYear()}-${two(date.getMonth() + 1)}-${two(date.getDate())}T${two(date.getHours())}:${two(date.getMinutes())}:${two(date.getSeconds())}`;
}
const VERSION = 1;
const HISTORY_LIMIT = 5000;
const KEY = "chess-ladder-state";

/**
 * `store` keeps one string ({get(), set(text)}; localStorage in the page), `bots` are {level, odds} with
 * `move(position, rating) → uci`, `ready()` tells whether the bots are loaded.
 */
export function createGames({ store, bots, ready = () => true, now = () => new Date(), id = () => crypto.randomUUID().replaceAll("-", "").slice(0, 12) }) {
  let state = null;

  function fresh() {
    const mode = () => ({ rating: scale.START, step: scale.STEP_START, last: 0, white_next: true, game: null, history: [] });
    return { version: VERSION, mode: "level", modes: { level: mode(), odds: mode() } };
  }

  function load() {
    if (state) return state;
    const text = store.get();
    const loaded = text ? JSON.parse(text) : fresh();
    if (loaded.version !== VERSION) throw new Error("неизвестная версия сохранения");
    state = loaded;
    return state;
  }

  const save = () => store.set(JSON.stringify(load()));

  function modeOf(name) {
    if (!MODES.includes(name)) throw new Error(`нет такого режима: ${name}`);
    return load().modes[name];
  }

  const positionOf = (game) => new Position(game.fen, game.moves);
  const userOf = (game) => (game.color === "white" ? "w" : "b");

  function create(name) {
    const mode = modeOf(name);
    const user = mode.white_next ? "w" : "b";
    const key = name === "odds" ? scale.oddsOf(mode.rating) : "";
    const game = {
      id: id(), mode: name, rating: mode.rating, color: user === "w" ? "white" : "black", odds: key,
      setting: name === "level" ? scale.settingOf(mode.rating) : null,
      fen: key ? odds.start(key, user === "w" ? "b" : "w") : START,
      moves: [], status: "play", end: null, date: now().toISOString(),
    };
    mode.game = game;
    mode.white_next = !mode.white_next;
    return game;
  }

  /** The mode's game; with an id, only if it is still that game. */
  function gameOf(name, gameId = null) {
    const mode = modeOf(name);
    const game = mode.game ?? create(name);
    if (gameId !== null && game.id !== gameId) throw new Error("на доске уже другая партия");
    return game;
  }

  /** result: "win", "loss" or "draw" for the user. Moves the rating and files the game. */
  function finish(game, result, how) {
    const mode = modeOf(game.mode);
    const score = { win: 1, draw: 0.5, loss: 0 }[result];
    const [rating, step, last] = scale.after(game.mode, mode.rating, mode.step, mode.last, score);
    Object.assign(mode, { rating, step, last });
    game.status = "over";
    game.end = { result, how, rating };
    mode.history.push({
      id: game.id, date: game.date, rating: game.rating, color: game.color, odds: game.odds, setting: game.setting,
      fen: game.fen, moves: game.moves.join(" "), result, how, rating_after: rating,
    });
    mode.history.splice(0, Math.max(0, mode.history.length - HISTORY_LIMIT));
  }

  function push(game, uci) {
    game.moves.push(uci);
    const over = positionOf(game).outcome();
    if (over) finish(game, over.winner === null ? "draw" : over.winner === userOf(game) ? "win" : "loss", over.how);
  }

  const botName = (game) => (game.mode === "level" ? `Maia ${game.setting ?? game.rating}` : `Stockfish ${odds.text(game.odds)}`.trim());
  /** The places of your moves in the game's list (the first mover of every game is White). */
  const ownMoves = (game) => game.moves.map((_, index) => index).filter((index) => index % 2 === (game.color === "white" ? 0 : 1));

  function viewGame(game) {
    const pos = positionOf(game);
    const playing = game.status === "play";
    const yours = playing && pos.turn === userOf(game);
    const dests = {};
    if (yours) {
      for (const move of pos.legal()) {
        dests[move.from] ??= [];
        if (!dests[move.from].includes(move.to)) dests[move.from].push(move.to);
      }
    }
    const last = game.moves.at(-1);
    return {
      id: game.id, mode: game.mode, rating: game.rating, color: game.color, odds: game.odds, odds_text: odds.text(game.odds),
      bot: botName(game), fen: pos.fen, turn: pos.turn === "w" ? "white" : "black", check: pos.chess.isCheck(),
      last: last ? [last.slice(0, 2), last.slice(2, 4)] : null, dests, san: pos.chess.history(), first: "white",
      status: game.status, end: game.end, your_turn: yours, bot_turn: playing && !yours,
      can_undo: yours && ownMoves(game).length > 0,
    };
  }

  /** The whole screen: the mode shown, both ratings, the game of the mode shown. */
  function view() {
    const current = load();
    const created = current.modes[current.mode].game === null;
    const game = gameOf(current.mode);
    if (created) save();
    return {
      mode: current.mode,
      modes: Object.fromEntries(MODES.map((name) => [name, { rating: current.modes[name].rating, games: current.modes[name].history.length }])),
      game: viewGame(game),
      bot_ready: ready(),
    };
  }

  const RESULT = { "win white": "1-0", "loss black": "1-0", "win black": "0-1", "loss white": "0-1" };

  function pgnOf(entry, name) {
    const pos = new Position(entry.fen, entry.moves ? entry.moves.split(" ") : []);
    const opponent = botName({ mode: name, rating: entry.rating, odds: entry.odds, setting: entry.setting });
    const result = RESULT[`${entry.result} ${entry.color}`] ?? "1/2-1/2";
    const headers = [
      ["Event", `Шахматная лестница: ${name === "level" ? "на равных" : "с форой"}`], ["Site", "?"],
      ["Date", localStamp(entry.date).slice(0, 10).replaceAll("-", ".")], ["Round", "?"],
      ["White", entry.color === "white" ? "Игрок" : opponent], ["Black", entry.color === "white" ? opponent : "Игрок"],
      ["Result", result], ["PlayerRating", String(entry.rating)],
    ];
    if (entry.how === "resign") headers.push(["Termination", "resignation"]);
    if (entry.fen !== START) headers.push(["FEN", entry.fen], ["SetUp", "1"]);
    const words = [];
    pos.chess.history().forEach((san, index) => {
      if (index % 2 === 0) words.push(`${index / 2 + 1}.`);
      words.push(san);
    });
    words.push(result);
    const lines = [];
    let line = "";
    for (const word of words) { // lines of at most 80 characters, as PGN asks
      if (line && line.length + 1 + word.length > 80) { lines.push(line); line = word; } else line = line ? `${line} ${word}` : word;
    }
    lines.push(line);
    return `${headers.map(([key, value]) => `[${key} "${value}"]`).join("\n")}\n\n${lines.join("\n")}\n\n`;
  }

  return {
    view,

    choose(name) {
      modeOf(name);
      load().mode = name;
      save();
      return view();
    },

    /** A fresh game once the last one is over. */
    new(name) {
      const game = modeOf(name).game;
      if (game && game.status === "play") {
        if (game.moves.length) throw new Error("партия ещё идёт");
        return view(); // a game nobody has moved in is new enough
      }
      create(name);
      save();
      return view();
    },

    move(name, gameId, uci) {
      const game = gameOf(name, gameId);
      const pos = positionOf(game);
      if (game.status !== "play" || pos.turn !== userOf(game)) throw new Error("сейчас не твой ход");
      const legal = pos.legal().map((move) => move.lan);
      const wanted = legal.includes(uci) ? uci : legal.includes(`${uci}q`) ? `${uci}q` : null; // a pawn reaching the end
      if (!wanted) throw new Error(`так ходить нельзя: ${uci}`);
      push(game, wanted);
      save();
      return view();
    },

    /** The bot's move. It thinks while the page stays alive; if the game changed meanwhile, its move is dropped. */
    async bot(name, gameId) {
      const game = gameOf(name, gameId);
      const pos = positionOf(game);
      if (game.status !== "play" || pos.turn === userOf(game)) return view();
      const played = game.moves.length;
      const reply = name === "level" ? await bots.level.move(pos, game.setting) : await bots.odds.move(pos, game.rating);
      const now = modeOf(name).game;
      if (now && now.id === gameId && now.status === "play" && now.moves.length === played) {
        push(now, reply);
        save();
      }
      return view();
    },

    /** Takes back your last move and the bot's answer to it. */
    undo(name, gameId) {
      const game = gameOf(name, gameId);
      if (game.status !== "play" || positionOf(game).turn !== userOf(game)) throw new Error("ход назад — только в свой ход");
      const own = ownMoves(game);
      if (!own.length) throw new Error("ты ещё не ходил");
      game.moves.length = own.at(-1);
      save();
      return view();
    },

    resign(name, gameId) {
      const game = gameOf(name, gameId);
      if (game.status !== "play") throw new Error("партия уже закончена");
      finish(game, "loss", "resign");
      save();
      return view();
    },

    /** The mode's finished games, the newest first. */
    history(name) {
      return modeOf(name).history.toReversed().map((entry) => ({
        id: entry.id, date: entry.date, rating: entry.rating, rating_after: entry.rating_after, color: entry.color,
        odds: entry.odds, result: entry.result, how: entry.how, odds_text: odds.text(entry.odds),
        moves: Math.floor(((entry.moves ? entry.moves.split(" ").length : 0) + 1) / 2),
      }));
    },

    /** {name, text}: one finished game as PGN, or all the mode's games in one file. */
    pgn(name, gameId = null) {
      let entries = modeOf(name).history;
      if (gameId !== null) entries = entries.filter((entry) => entry.id === gameId);
      if (!entries.length) throw new Error("нет такой партии");
      const stamp = gameId ? localStamp(entries.at(-1).date).replaceAll(":", "").replace("T", "-") : "all";
      return { name: `ladder-${name}-${stamp}.pgn`, text: entries.map((entry) => pgnOf(entry, name)).join("") };
    },

    /** Removes a game from the list; the rating stays. */
    delete(name, gameId) {
      const mode = modeOf(name);
      mode.history = mode.history.filter((entry) => entry.id !== gameId);
      save();
      return this.history(name);
    },

    /** Drops the state held in memory (tests). */
    forget() { state = null; },
  };
}

export const browserStore = {
  get: () => localStorage.getItem(KEY),
  set: (text) => localStorage.setItem(KEY, text),
};
