// The page's own sounds, made in the browser — no files. The Mac's app plays Lichess's "standard" set, which is
// not free to publish; the free "sfx" set the page had first was called too sharp (2026-11-30): a third of its
// move sound sits between 2 and 5 kHz and it is louder. What is wanted is a short dull knock, like a piece put
// down on a wooden board: nothing above 2 kHz, most of it under 800 Hz, over in a few hundredths of a second.
// So a move is a burst of noise through a narrow low filter with a low thump under it; a capture adds a second,
// slightly higher knock; the end of a game is two soft notes — up for a win, down for a loss, level for a draw.
// tests/browser/test_sound.py holds the knocks to those numbers.

export const NAMES = ["Move", "Capture", "Victory", "Defeat", "Draw"];
const LENGTH = { Move: 0.09, Capture: 0.13, Victory: 0.62, Defeat: 0.62, Draw: 0.62 }; // seconds
const NOTES = { Victory: [523.25, 783.99], Defeat: [392.0, 293.66], Draw: [440.0, 440.0] }; // Hz

/** The same noise every time (a small generator), so a sound is the same on every device. */
function noise(context, seconds) {
  const buffer = context.createBuffer(1, Math.ceil(seconds * context.sampleRate), context.sampleRate);
  const data = buffer.getChannelData(0);
  let seed = 1234567;
  for (let index = 0; index < data.length; index += 1) {
    seed = (seed * 1664525 + 1013904223) >>> 0;
    data[index] = seed / 2147483648 - 1;
  }
  return buffer;
}

/** A knock: noise through a band filter, dying away in `decay` seconds. */
function knock(context, at, { frequency, width, level, decay }) {
  const source = new AudioBufferSourceNode(context, { buffer: noise(context, decay + 0.02) });
  const band = new BiquadFilterNode(context, { type: "bandpass", frequency, Q: width });
  const soft = new BiquadFilterNode(context, { type: "lowpass", frequency: 1600, Q: 0.5 });
  const gain = new GainNode(context, { gain: 0 });
  gain.gain.setValueAtTime(0, at);
  gain.gain.linearRampToValueAtTime(level, at + 0.002);
  gain.gain.exponentialRampToValueAtTime(0.0005, at + decay);
  source.connect(band).connect(soft).connect(gain).connect(context.destination);
  source.start(at);
}

/** The body of the knock: a low tone sliding down. */
function thump(context, at, { from, to, level, decay }) {
  const tone = new OscillatorNode(context, { type: "sine", frequency: from });
  tone.frequency.setValueAtTime(from, at);
  tone.frequency.exponentialRampToValueAtTime(to, at + decay);
  const gain = new GainNode(context, { gain: 0 });
  gain.gain.setValueAtTime(0, at);
  gain.gain.linearRampToValueAtTime(level, at + 0.003);
  gain.gain.exponentialRampToValueAtTime(0.0005, at + decay);
  tone.connect(gain).connect(context.destination);
  tone.start(at);
  tone.stop(at + decay + 0.01);
}

/** A soft note: a sine with a slow start and a long fade. */
function note(context, at, frequency) {
  const tone = new OscillatorNode(context, { type: "sine", frequency });
  const gain = new GainNode(context, { gain: 0 });
  gain.gain.setValueAtTime(0, at);
  gain.gain.linearRampToValueAtTime(0.16, at + 0.02);
  gain.gain.exponentialRampToValueAtTime(0.0005, at + 0.36);
  tone.connect(gain).connect(context.destination);
  tone.start(at);
  tone.stop(at + 0.38);
}

function draw(context, name) {
  if (name === "Move") {
    knock(context, 0, { frequency: 560, width: 1.1, level: 2.5, decay: 0.045 });
    thump(context, 0, { from: 420, to: 320, level: 0.16, decay: 0.035 });
    thump(context, 0, { from: 240, to: 170, level: 0.3, decay: 0.035 });
  } else if (name === "Capture") {
    knock(context, 0, { frequency: 560, width: 1.1, level: 1.9, decay: 0.045 });
    thump(context, 0, { from: 420, to: 300, level: 0.15, decay: 0.04 });
    thump(context, 0, { from: 240, to: 160, level: 0.2, decay: 0.04 });
    knock(context, 0.03, { frequency: 980, width: 1.3, level: 1.2, decay: 0.065 });
  } else {
    const [first, second] = NOTES[name];
    note(context, 0, first);
    note(context, 0.2, second);
  }
}

/** One sound as an AudioBuffer at this sample rate. */
export async function render(name, sampleRate = 44100) {
  const context = new OfflineAudioContext(1, Math.ceil(LENGTH[name] * sampleRate), sampleRate);
  draw(context, name);
  return context.startRendering();
}
