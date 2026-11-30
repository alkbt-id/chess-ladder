// The two bots in the page — ladder/engines.py for the browser, move for move the same rules; why each of them is
// what it is, is told there. Maia (./maia.js) and Stockfish (./stockfish.js) are handed in.
import { HISTORY } from "./maia.js";

export const TOP_SHARE = 0.9; // the level bot draws among the likeliest moves that together have this much probability
export const FULL_NODES = 500_000; // Stockfish playing on its own
export const LOOK_NODES = 200_000; // Stockfish listing its best moves
export const LINES = 8;
export const GUARD = 150; // centipawns: a move this much worse than Stockfish's best is not sound…
export const LOST = -600; // …and wider below this score: a quarter of the rest
export const BEHIND = -100; // centipawns: from here down the odds bot plays for a person's mistakes
export const STRONG = 2600; // the rating Maia takes the odds bot for
export const REPLIES = 6;
export const REPLY_SHARE = 0.9;
export const RESULT_PAWNS = 10;
export const SETTLE_DEPTH = 6;
export const OVER = 1000;
export const MATE = 10_000;
const VALUE = { p: 1, n: 3, b: 3, r: 5, q: 9, k: 0 };
// one-move sight: pawns given up at once → the rating at which half the players notice, how fast that grows
export const SIGHT = [[1, 1300, 150], [3, 900, 100], [5, 800, 100]];
export const CONFIRM = 90; // centipawns Stockfish must lose for a pawn given up to count as a loss…
export const CONFIRM_PIECE = 60; // …and for every pawn of a larger loss
export const CONFIRM_NODES = 150_000;
export const CONFIRM_LINES = 10;
export const CONFIRM_SHARE = 0.02;
export const CONFIRM_UNTIL = 600;

/** What Maia is asked about a position: its last positions, the legal moves, who moves, the two ratings. */
export function item(pos, own, other) {
  return { fens: pos.fens.slice(-HISTORY), legal: pos.legal().map((move) => move.lan), turn: pos.turn, self: own, oppo: other };
}

export const expected = (answer) => answer.wdl[0] + answer.wdl[1] / 2;

/** The head of a policy: moves from the likeliest down until they cover `share` of the probability. */
export function likeliest(policy, share, most = Infinity) {
  const out = [];
  let covered = 0;
  for (const [move, part] of policy) {
    if (covered >= share || out.length >= most) break;
    out.push([move, part]);
    covered += part;
  }
  return out;
}

/** The chance that a player of this rating notices a move gives up `loss` pawns at once. */
export function seen(rating, loss) {
  const [, middle, spread] = SIGHT.filter(([size]) => size <= loss).at(-1);
  return 1 / (1 + Math.exp(-(rating - middle) / spread));
}

// The counting below runs hundreds of times for one move of the odds bot, so it works on chess.js's own board and
// move list (`_board`, `_turn`, `_moves`, `_makeMove`, `_undoMove`) and skips what the public calls add for every
// move: its SAN and the FEN before and after. The file is vendored, so these names do not change under us;
// tests/web checks the counts against the Mac's on real positions.
const square = (index) => "abcdefgh"[index & 7] + (8 - (index >> 4));
const uciOf = (move) => square(move.from) + square(move.to) + (move.promotion ?? "");

function materialRaw(chess) {
  const board = chess._board;
  const turn = chess._turn;
  let total = 0;
  for (let index = 0; index < 120; index += 1) {
    if (index & 0x88) { index += 7; continue; }
    const piece = board[index];
    if (piece) total += piece.color === turn ? VALUE[piece.type] : -VALUE[piece.type];
  }
  return total;
}

function settleRaw(chess, depth, alpha, beta) {
  let best;
  let moves;
  if (chess.isCheck()) {
    moves = chess._moves(); // no standing still in check
    if (!moves.length) return -OVER;
    best = -OVER;
  } else {
    best = materialRaw(chess); // the side to move may leave everything as it is
    if (depth === 0 || best >= beta) return best;
    alpha = Math.max(alpha, best);
    moves = chess._moves().filter((move) => move.captured);
  }
  if (depth === 0) return materialRaw(chess);
  const gain = (move) => 10 * VALUE[move.captured ?? "p"] - VALUE[move.piece];
  moves.sort((a, b) => gain(b) - gain(a));
  for (const move of moves) {
    chess._makeMove(move);
    const score = -settleRaw(chess, depth - 1, -beta, -alpha);
    chess._undoMove();
    best = Math.max(best, score);
    alpha = Math.max(alpha, score);
    if (alpha >= beta) break;
  }
  return best;
}

/** The material of the side to move minus the other side's, in pawns. */
export const material = (pos) => materialRaw(pos.chess);

/** The material balance for the side to move once the captures have played out, both sides taking only what pays. */
export const settle = (pos, depth = SETTLE_DEPTH) => settleRaw(pos.chess, depth, -OVER, OVER);

/** The centipawns Stockfish must lose for a move that gives up `loss` pawns to count as a loss. */
export const confirmedFrom = (loss) => (loss === 1 ? CONFIRM : CONFIRM_PIECE * Math.min(loss, 9));

/** For every move (UCI), the pawns it gives up at once against the best of them. Mating moves give nothing up. */
export function givenUp(pos, moves) {
  const wanted = new Set(moves);
  const chess = pos.chess;
  const left = new Map();
  for (const move of chess._moves()) {
    const uci = uciOf(move);
    if (!wanted.has(uci)) continue;
    chess._makeMove(move);
    left.set(uci, -settleRaw(chess, SETTLE_DEPTH, -OVER, OVER));
    chess._undoMove();
  }
  const quiet = [...left.values()].filter((value) => value < OVER / 2);
  const best = quiet.length ? Math.max(...quiet) : 0;
  return new Map(moves.map((move) => [move, left.get(move) < OVER / 2 ? Math.max(0, best - left.get(move)) : 0]));
}

/**
 * Maia's policy as a player of this rating plays it (ladder/engines.human): the likeliest moves, and of those that
 * give material up at once only the share that goes unseen. With `stockfish` every loss is confirmed first.
 * [[uci, share], …] likeliest first, the shares adding up to 1.
 */
export async function human(pos, policy, rating, stockfish = null) {
  let head = likeliest(policy, TOP_SHARE);
  const inside = new Set(head.map(([move]) => move));
  const loss = givenUp(pos, policy.map(([move]) => move));
  const least = head.length ? Math.min(...head.map(([move]) => loss.get(move))) : 0;
  head = head.concat(policy.filter(([move]) => !inside.has(move) && loss.get(move) < least));
  const flagged = head.filter(([move]) => loss.get(move) > 0).map(([move]) => move);
  if (stockfish && flagged.length) {
    const lines = await stockfish.lines(pos, CONFIRM_NODES, CONFIRM_LINES);
    const best = lines[0][1];
    const worth = new Map(lines);
    if (Math.abs(best) < CONFIRM_UNTIL) {
      const shares = new Map(head);
      for (const move of flagged) {
        if (!worth.has(move) && shares.get(move) >= CONFIRM_SHARE) worth.set(move, await stockfish.score(pos, move, CONFIRM_NODES / 5));
        if (worth.has(move) && best - worth.get(move) < confirmedFrom(loss.get(move))) loss.set(move, 0);
      }
    }
  }
  let weighed = head.map(([move, share]) => [move, loss.get(move) ? share * (1 - seen(rating, loss.get(move))) : share]);
  let total = weighed.reduce((sum, [, weight]) => sum + weight, 0);
  if (total <= 0) {
    weighed = head;
    total = head.reduce((sum, [, share]) => sum + share, 0) || 1;
  }
  return weighed.map(([move, weight]) => [move, weight / total]).sort((a, b) => b[1] - a[1]);
}

/** «На равных»: Maia's move for a player of the rating, with only likely moves and one-move sight. */
export function createLevelBot(maia, stockfish, random = Math.random) {
  return {
    async move(pos, rating) {
      const [answer] = await maia.evaluate([item(pos, rating, rating)]);
      const moves = await human(pos, answer.policy, rating, stockfish);
      if (!moves.length) throw new Error("Maia не предложила хода");
      let at = random() * moves.reduce((sum, [, share]) => sum + share, 0);
      for (const [move, share] of moves) {
        at -= share;
        if (at <= 0) return move;
      }
      return moves.at(-1)[0];
    },
  };
}

function finished(over, bot) {
  if (over.winner === null) return 0;
  return over.winner === bot ? OVER / 2 : -OVER / 2;
}

/** «С форой»: Stockfish at full strength; while it is behind, the sound move that is hardest for a person. */
export function createOddsBot(maia, stockfish) {
  const bot = {
    score: 0, // how Stockfish judged the position at the last move, for the mover
    async move(pos, rating) {
      let lines = await stockfish.lines(pos, LOOK_NODES, LINES);
      let best = bot.score = lines[0][1];
      if (best > BEHIND || lines.length === 1) {
        if (lines.length > 1 && best < MATE - 100) { // no mate in sight yet: the full search
          const [[move, score]] = await stockfish.lines(pos, FULL_NODES, 1);
          bot.score = score;
          return move;
        }
        return lines[0][0];
      }
      // the move that takes a piece may not be among Stockfish's lines in a lost position: it is asked about too
      const legal = pos.legal().map((move) => move.lan);
      const loss = givenUp(pos, legal);
      const least = Math.min(...lines.map(([move]) => loss.get(move)));
      const known = new Set(lines.map(([move]) => move));
      lines = [...lines];
      for (const move of legal) {
        if (loss.get(move) < least && !known.has(move)) lines.push([move, await stockfish.score(pos, move, LOOK_NODES / 4)]);
      }
      best = Math.max(...lines.map(([, score]) => score));
      const guard = best > -MATE + 100 ? GUARD + Math.floor(Math.max(0, LOST - best) / 4) : MATE;
      return bot.practical(pos, lines.filter(([, score]) => score >= best - guard), rating);
    },

    /** Of the sound moves, the one that leaves the bot best off on average over a person's likely answers. */
    async practical(pos, sound, rating) {
      const me = pos.turn;
      const worth = new Map();
      const open = [];
      const items = [];
      for (const [move] of sound) {
        pos.push(move);
        const over = pos.outcome();
        if (over) worth.set(move, finished(over, me));
        else { open.push(move); items.push(item(pos, rating, STRONG)); }
        pos.pop();
      }
      // one look for every move: what the person answers, and how the game ends for them from there
      const answers = await maia.evaluate(items);
      for (const [index, move] of open.entries()) {
        pos.push(move);
        const replies = likeliest(await human(pos, answers[index].policy, rating), REPLY_SHARE, REPLIES);
        const total = replies.reduce((sum, [, share]) => sum + share, 0) || 1;
        let left = 0;
        for (const [reply, share] of replies) {
          pos.push(reply);
          const over = pos.outcome();
          left += (share / total) * (over ? finished(over, me) : settle(pos));
          pos.pop();
        }
        pos.pop();
        worth.set(move, left + RESULT_PAWNS * (1 - expected(answers[index])));
      }
      // the best average; of equal ones, Stockfish's own order
      let chosen = sound[0];
      const key = ([move, score]) => [Math.round(worth.get(move) * 100) / 100, score];
      for (const pair of sound.slice(1)) {
        const [a, b] = [key(pair), key(chosen)];
        if (a[0] > b[0] || (a[0] === b[0] && a[1] > b[1])) chosen = pair;
      }
      return chosen[0];
    },
  };
  return bot;
}
