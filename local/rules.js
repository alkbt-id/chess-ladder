// A game's position in the page, and when a game is over — ladder/rules.py for the browser. chess.js knows the
// rules; a Position keeps what the bots need beside it: the moves in UCI and the FEN after each of them.
import { Chess } from "../vendor/chess.js";

export const START = "rnbqkbnr/pppppppp/8/8/8/8/PPPPPPPP/RNBQKBNR w KQkq - 0 1";

export class Position {
  constructor(fen = START, moves = []) {
    this.start = fen;
    this.chess = new Chess(fen);
    this.moves = [];
    this.fens = [this.chess.fen()];
    for (const uci of moves) this.push(uci);
  }

  /** Plays a move given in UCI; an illegal one throws. */
  push(uci) {
    this.chess.move({ from: uci.slice(0, 2), to: uci.slice(2, 4), promotion: uci[4] });
    this.moves.push(uci);
    this.fens.push(this.chess.fen());
  }

  pop() {
    this.chess.undo();
    this.moves.pop();
    this.fens.pop();
  }

  get turn() { return this.chess.turn(); }
  get fen() { return this.fens.at(-1); }

  /** The legal moves as chess.js gives them; `lan` is the move in UCI. */
  legal() { return this.chess.moves({ verbose: true }); }

  /** {winner: "w" | "b" | null, how} for a finished game, null while it goes on (ladder/rules.py). */
  outcome() {
    const c = this.chess;
    if (c.isCheckmate()) return { winner: c.turn() === "w" ? "b" : "w", how: "mate" };
    if (c.isStalemate()) return { winner: null, how: "stalemate" };
    if (c.isInsufficientMaterial()) return { winner: null, how: "material" };
    if (c.isThreefoldRepetition()) return { winner: null, how: "repetition" };
    if (c.isDrawByFiftyMoves()) return { winner: null, how: "fifty" };
    return null;
  }
}
