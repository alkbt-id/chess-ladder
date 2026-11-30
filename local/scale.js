// The scale of both modes and how a game moves a rating — ladder/scale.py for the browser. What a rating means
// is told there; the measured odds come from ladder/calibration.json, given to `setCalibration` before use.
export const START = 1200;
export const STEP_START = 200;
export const STEP_MIN = 50;
export const GRID = 50;
export const LEVEL_LOW = 100;
export const LEVEL_HIGH = 2600;

let ODDS = []; // [[key, rating], …] weakest first

export function setCalibration(data) {
  ODDS = Object.entries(data.odds).map(([key, rating]) => [key, Number(rating)]).sort((a, b) => a[1] - b[1]);
}

export const settingOf = (rating) => Math.round(Math.min(LEVEL_HIGH, Math.max(LEVEL_LOW, rating)));

/** The odds that bring the odds bot closest to this rating; of two as close, the heavier. */
export function oddsOf(rating) {
  let best = ODDS[0];
  for (const item of ODDS) {
    const closer = Math.abs(item[1] - rating) - Math.abs(best[1] - rating);
    if (closer < 0 || (closer === 0 && item[1] < best[1])) best = item;
  }
  return best[0];
}

export function bounds(mode) {
  if (mode === "level") return [LEVEL_LOW, LEVEL_HIGH];
  return [Math.ceil(ODDS[0][1] / GRID) * GRID, Math.floor(ODDS.at(-1)[1] / GRID) * GRID];
}

/** [rating, step, last] after a game: score 1, 0.5 or 0. */
export function after(mode, rating, step, last, score) {
  if (score === 0.5) return [rating, step, last];
  const direction = score === 1 ? 1 : -1;
  if (last && direction !== last) step = Math.max(STEP_MIN, Math.floor(step / 2));
  const [low, high] = bounds(mode);
  return [Math.min(high, Math.max(low, rating + direction * step)), step, direction];
}
