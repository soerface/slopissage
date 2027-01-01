// Sound effects, synthesized so that there are no files to load. As cheap as the pictures.

/** The effects that lead from one state of the game to the next. */
export function soundsFor(before, after) {
  if (!before || !after.game) return [];
  if (after.drowsy && !before.drowsy) return ['turn']; // are you still there?
  if (!before.game) return after.phase === 'clue' ? ['start'] : [];
  const old = before.game;
  const game = after.game;
  if (old.cards.some((c, i) => c.revealed && !game.cards[i].revealed)) return []; // another game

  const sounds = [];
  const count = (cards) => cards.filter((c) => c.marks.length || c.marked).length;
  const revealed = game.cards.filter((c, i) => c.revealed && !old.cards[i].revealed);
  for (const card of revealed) {
    if (before.phase === 'critic') sounds.push('stamp');
    else if (card.kind === 'black') sounds.push('black');
    else if (card.kind === 'neutral') sounds.push('neutral');
    else sounds.push(card.kind === old.turn ? 'right' : 'wrong');
  }
  if (!revealed.length && after.phase === 'guess' && count(game.cards) > count(old.cards)) sounds.push('mark');
  if (game.turn === old.turn && (game.painting?.done ?? 0) > (old.painting?.done ?? 0)) sounds.push('painted');

  if (after.phase !== before.phase) {
    if (after.phase === 'painting') sounds.push('brush');
    if (after.phase === 'guess') sounds.push('show');
    if (after.phase === 'critic') sounds.push('critic');
    if (after.phase === 'over') sounds.push(won(after) ? 'win' : 'lose');
  } else if (after.phase === 'guess' && game.history.length > old.history.length) {
    sounds.push('show'); // a prepared picture, right after the other team's turn
  }
  const newTurn = game.turn !== old.turn || (before.phase === 'critic' && after.phase === 'clue');
  if (newTurn && game.turn === after.you.team && ['clue', 'painting', 'review'].includes(after.phase)) sounds.push('turn');
  return sounds;
}

/** Whoever only watches celebrates with the winners. */
function won({ duo, game, you }) {
  if (duo) return game.winner === 'red';
  return you.shared || !you.team || you.team === game.winner;
}

function tone(ctx, out, { at = 0, f, to = f, length = 0.2, type = 'sine', volume = 0.3, vibrato = 0, cut }) {
  const start = ctx.currentTime + at;
  const osc = ctx.createOscillator();
  const gain = ctx.createGain();
  osc.type = type;
  osc.frequency.setValueAtTime(f, start);
  osc.frequency.exponentialRampToValueAtTime(to, start + length);
  if (vibrato) {
    const lfo = ctx.createOscillator();
    const depth = ctx.createGain();
    lfo.frequency.value = 6;
    depth.gain.value = vibrato;
    lfo.connect(depth).connect(osc.frequency);
    lfo.start(start);
    lfo.stop(start + length);
  }
  gain.gain.setValueAtTime(0.0001, start);
  gain.gain.exponentialRampToValueAtTime(volume, start + 0.012);
  gain.gain.setValueAtTime(volume, start + Math.max(0.012, length * 0.4));
  gain.gain.exponentialRampToValueAtTime(0.0001, start + length);
  if (cut) {
    const filter = ctx.createBiquadFilter();
    filter.type = 'lowpass';
    filter.frequency.value = cut;
    osc.connect(filter).connect(gain);
  } else osc.connect(gain);
  gain.connect(out);
  osc.start(start);
  osc.stop(start + length);
}

function noise(ctx, out, { at = 0, length = 0.2, f = 1000, to = f, volume = 0.3, q = 1 }) {
  const start = ctx.currentTime + at;
  const buffer = ctx.createBuffer(1, Math.ceil(ctx.sampleRate * length), ctx.sampleRate);
  const data = buffer.getChannelData(0);
  for (let i = 0; i < data.length; i++) data[i] = Math.random() * 2 - 1;
  const source = ctx.createBufferSource();
  source.buffer = buffer;
  const filter = ctx.createBiquadFilter();
  filter.type = 'bandpass';
  filter.Q.value = q;
  filter.frequency.setValueAtTime(f, start);
  filter.frequency.exponentialRampToValueAtTime(to, start + length);
  const gain = ctx.createGain();
  gain.gain.setValueAtTime(volume, start);
  gain.gain.exponentialRampToValueAtTime(0.0001, start + length);
  source.connect(filter).connect(gain).connect(out);
  source.start(start);
}

/** A kazoo: two buzzing voices that don't quite agree on the pitch. */
function kazoo(ctx, out, at, f, length, volume = 0.16) {
  tone(ctx, out, { at, f, length, type: 'sawtooth', volume, vibrato: 7, cut: 2200 });
  tone(ctx, out, { at: at + 0.015, f: f * 1.025, length, type: 'square', volume: volume * 0.5, vibrato: 9, cut: 1700 });
}

/** Each gets the context, the output, and when to start. `EFFECTS` maps to [length in seconds, function]. */
export const EFFECTS = {
  mark: [0.06, (c, o, t) => tone(c, o, { at: t, f: 900, to: 1200, length: 0.06, type: 'triangle', volume: 0.25 })],
  right: [0.45, (c, o, t) => {
    tone(c, o, { at: t, f: 784, length: 0.16, type: 'triangle', volume: 0.35 });
    tone(c, o, { at: t + 0.1, f: 1175, length: 0.35, type: 'triangle', volume: 0.35 });
  }],
  neutral: [0.3, (c, o, t) => {
    tone(c, o, { at: t, f: 190, to: 90, length: 0.25, type: 'triangle', volume: 0.6 });
    noise(c, o, { at: t, f: 400, length: 0.08, volume: 0.4 });
  }],
  wrong: [0.55, (c, o, t) => {
    tone(c, o, { at: t, f: 233, length: 0.2, type: 'square', volume: 0.18, cut: 1400 });
    tone(c, o, { at: t + 0.2, f: 165, length: 0.35, type: 'square', volume: 0.18, cut: 1400 });
  }],
  black: [1.3, (c, o, t) => {
    noise(c, o, { at: t, f: 900, to: 60, length: 1.2, volume: 1, q: 0.6 });
    tone(c, o, { at: t, f: 110, to: 32, length: 1.3, type: 'sawtooth', volume: 0.45, cut: 700 });
  }],
  brush: [0.6, (c, o, t) => {
    noise(c, o, { at: t, f: 900, to: 3200, length: 0.28, volume: 0.45, q: 2 });
    noise(c, o, { at: t + 0.3, f: 2800, to: 800, length: 0.3, volume: 0.45, q: 2 });
  }],
  painted: [0.12, (c, o, t) => tone(c, o, { at: t, f: 320, to: 1100, length: 0.12, volume: 0.45 })],
  show: [0.9, (c, o, t) => {
    kazoo(c, o, t, 392, 0.14);
    kazoo(c, o, t + 0.15, 392, 0.12);
    kazoo(c, o, t + 0.29, 581, 0.6); // a D that is not quite there
  }],
  turn: [0.6, (c, o, t) => {
    tone(c, o, { at: t, f: 660, length: 0.25, volume: 0.3 });
    tone(c, o, { at: t + 0.16, f: 880, length: 0.44, volume: 0.3 });
  }],
  start: [1, (c, o, t) => [262, 330, 392, 530].forEach((f, i) => kazoo(c, o, t + i * 0.15, f, i === 3 ? 0.5 : 0.14))],
  critic: [1.1, (c, o, t) => {
    for (const f of [147, 156, 208]) tone(c, o, { at: t, f, length: 0.3, type: 'sawtooth', volume: 0.16, cut: 900 });
    for (const f of [139, 147, 196]) tone(c, o, { at: t + 0.35, f, length: 0.75, type: 'sawtooth', volume: 0.16, cut: 900, vibrato: 2 });
  }],
  stamp: [0.25, (c, o, t) => {
    tone(c, o, { at: t, f: 140, to: 50, length: 0.2, volume: 0.9 });
    noise(c, o, { at: t, f: 1800, to: 500, length: 0.09, volume: 0.6 });
  }],
  win: [1.7, (c, o, t) => {
    [523, 523, 523, 698, 659, 698, 880].forEach((f, i) => kazoo(c, o, t + [0, 0.13, 0.26, 0.39, 0.66, 0.79, 0.92][i], f, [0.1, 0.1, 0.1, 0.25, 0.1, 0.1, 0.75][i]));
    for (let i = 0; i < 6; i++) noise(c, o, { at: t + 0.95 + i * 0.1, f: 2500 + i * 400, length: 0.12, volume: 0.25 });
  }],
  lose: [2.1, (c, o, t) => {
    [294, 277, 262].forEach((f, i) => tone(c, o, { at: t + i * 0.38, f, to: f * 0.96, length: 0.34, type: 'sawtooth', volume: 0.3, cut: 1000 }));
    tone(c, o, { at: t + 1.14, f: 247, to: 196, length: 0.95, type: 'sawtooth', volume: 0.32, cut: 1000, vibrato: 9 });
  }],
};

// --- playing ---

let ctx;
let out;

/** Browsers allow sound only after the first click or key. */
export function unlock() {
  if (!ctx) {
    ctx = new AudioContext();
    out = ctx.createGain();
    out.gain.value = 0.5;
    const limiter = ctx.createDynamicsCompressor();
    out.connect(limiter);
    limiter.connect(ctx.destination);
  }
  if (ctx.state === 'suspended') ctx.resume();
}

export const muted = () => localStorage.getItem('muted') === '1';

export function toggleSound() {
  localStorage.setItem('muted', muted() ? '0' : '1');
  play(['turn']);
}

/** One after the other, so that the end of the game doesn't drown the card that caused it. */
export function play(names) {
  if (ctx?.state !== 'running' || muted()) return;
  let at = 0.01;
  for (const name of names) {
    const [length, effect] = EFFECTS[name];
    effect(ctx, out, at);
    at += length * 0.8;
  }
}
