// Piece odds: what the bot starts without — ladder/odds.py for the browser.
import { Chess } from "../vendor/chess.js";
import { START } from "./rules.js";

// the squares on White's side, in the order they are emptied (mirrored when the bot is Black)
const SQUARES = { q: ["d1"], r: ["a1", "h1"], n: ["b1", "g1"], b: ["c1", "f1"], p: ["f2", "c2", "a2", "h2"] };
const POINTS = { q: 9, r: 5, b: 3, n: 3, p: 1 };
const ORDER = "qrnbp";

export function counts(key) {
  const out = {};
  for (const letter of ORDER) if (key.includes(letter)) out[letter] = key.split(letter).length - 1;
  const again = Object.entries(out).map(([letter, n]) => letter.repeat(n)).join("");
  if (again !== key || Object.entries(out).some(([letter, n]) => n > SQUARES[letter].length)) throw new Error(`нет такой форы: ${key}`);
  return out;
}

export const points = (key) => Object.entries(counts(key)).reduce((sum, [letter, n]) => sum + POINTS[letter] * n, 0);

const mirror = (square) => square[0] + (9 - Number(square[1]));

/** The starting position with the giver's ("w" | "b") pieces taken off, as a FEN; White moves first as always. */
export function start(key, giver) {
  if (!key) return START;
  const chess = new Chess(START);
  const gone = [];
  for (const [letter, n] of Object.entries(counts(key))) {
    for (const square of SQUARES[letter].slice(0, n)) gone.push(giver === "w" ? square : mirror(square));
  }
  for (const square of gone) chess.remove(square);
  const [placement, turn, castling] = chess.fen().split(" ");
  const rank = giver === "w" ? "1" : "8";
  const lost = (giver === "w" ? ["Q", "K"] : ["q", "k"]).filter((_, side) => gone.includes((side === 0 ? "a" : "h") + rank));
  const rights = [...castling].filter((right) => !lost.includes(right)).join("") || "-";
  return `${placement} ${turn} ${rights} - 0 1`;
}

const ONE = { q: "ферзя", r: "ладьи", n: "коня", b: "слона", p: "пешки" };
const MANY = { r: "ладей", n: "коней", b: "слонов", p: "пешек" };
const NUMBER = { 2: "двух", 3: "трёх", 4: "четырёх" };
const ALL = { q: 1, r: 2, n: 2, b: 2 };
const join = (parts) => (parts.length === 1 ? parts[0] : `${parts.slice(0, -1).join(", ")} и ${parts.at(-1)}`);

/** «без ферзя и ладьи», «без всех фигур и двух пешек»; empty for no odds. */
export function text(key) {
  if (!key) return "";
  let have = counts(key);
  const parts = [];
  if (Object.entries(ALL).every(([letter, n]) => (have[letter] ?? 0) === n)) {
    parts.push("всех фигур");
    have = "p" in have ? { p: have.p } : {};
  }
  for (const [letter, n] of Object.entries(have)) parts.push(n === 1 ? ONE[letter] : `${NUMBER[n]} ${MANY[letter]}`);
  return `без ${join(parts)}`;
}
