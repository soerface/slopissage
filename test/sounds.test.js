import test from 'node:test';
import assert from 'node:assert/strict';
import { Room } from '../game.js';
import { EFFECTS, soundsFor } from '../public/sounds.js';

function game(settings = {}) {
  const room = new Room('TEST');
  const [a, b] = ['a', 'b'].map((name) => room.players.get(room.join(name)));
  for (const [key, value] of Object.entries({ mode: 'duo', critic: 'mild', rerolls: 0, ...settings })) room.set(key, value);
  room.sit(a, 'red', true);
  room.sit(b, 'red', false);
  /** What b hears of a move. */
  const hear = (move) => {
    const before = structuredClone(room.view(b));
    move();
    const sounds = soundsFor(before, structuredClone(room.view(b)));
    assert.ok(sounds.every((name) => EFFECTS[name]));
    return sounds;
  };
  const reveal = (kind) => () => room.reveal(b, room.game.cards.findIndex((c) => c.kind === kind && !c.revealed));
  return { room, a, b, hear, reveal };
}

test('a turn against the critic sounds right', () => {
  const { room, a, b, hear, reveal } = game();
  let job;
  assert.deepEqual(hear(() => room.start()), ['start']);
  assert.deepEqual(hear(() => (job = room.prompt(a, 'x', 3))), ['brush']);
  assert.deepEqual(hear(() => room.painted(job, ['img'])), ['show']);
  const open = room.game.cards.findIndex((c) => c.kind === 'red');
  assert.deepEqual(hear(() => room.mark(b, open)), ['mark']);
  assert.deepEqual(hear(() => room.mark(b, open)), []);
  assert.deepEqual(hear(reveal('red')), ['right']);
  assert.deepEqual(hear(reveal('neutral')), ['neutral', 'critic']);
  assert.deepEqual(hear(() => room.criticStep()), ['stamp', 'turn']);
});

test('the end of the game', () => {
  const lost = game();
  lost.room.start();
  lost.room.painted(lost.room.prompt(lost.a, 'x', 9), ['img']);
  assert.deepEqual(lost.hear(lost.reveal('black')), ['black', 'lose']);

  const won = game();
  won.room.start();
  won.room.painted(won.room.prompt(won.a, 'x', 9), ['img']);
  for (let i = 0; i < 8; i++) won.reveal('red')();
  assert.deepEqual(won.hear(won.reveal('red')), ['right', 'win']);
});

test('each of several pictures', () => {
  const { room, a, hear } = game({ pictures: 2 });
  room.start();
  const job = room.prompt(a, 'x', 1);
  assert.deepEqual(hear(() => job.images.push('one')), ['painted']);
  assert.deepEqual(hear(() => room.painted(job, ['one', 'two'])), ['painted']);
});

test('silence when joining or when nothing happens', () => {
  const { room, b, hear } = game();
  room.start();
  assert.deepEqual(soundsFor(null, room.view(b)), []);
  assert.deepEqual(hear(() => {}), []);
});
