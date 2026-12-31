import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync, readdirSync } from 'node:fs';
import { Room } from '../game.js';

const dir = new URL('saved/', import.meta.url);

/** Plays on from wherever the room is, until the game is over. */
function playOn(room) {
  const by = (master) => {
    const team = room.game.turn;
    const all = [...room.players.values()];
    return room.local ? all.find((p) => p.master) : all.find((p) => p.team === team && p.master === master);
  };
  for (let steps = 0; room.phase !== 'over'; steps++) {
    assert.ok(steps < 300, `stuck in ${room.phase}`);
    for (const player of room.players.values()) assert.ok(room.view(player).game);
    if (room.phase === 'clue') room.prompt(by(true), 'qwertz', 2);
    else if (room.phase === 'painting') room.painted(room.game.clue.job, ['x', 'y']);
    else if (room.phase === 'review') room.show(by(true), 0);
    else if (room.phase === 'critic') room.criticStep();
    else room.reveal(by(false), room.game.cards.findIndex((c) => c.kind !== 'black' && !c.revealed));
  }
}

for (const file of readdirSync(dir).filter((name) => name.endsWith('.json'))) {
  for (const [title, data] of Object.entries(JSON.parse(readFileSync(new URL(file, dir), 'utf8')))) {
    test(`a room saved by version ${file}: ${title}`, () => {
      const room = Room.restore(structuredClone(data));
      for (const player of room.players.values()) room.view(player);
      if (room.phase === 'lobby') room.start();
      else assert.ok(room.imagesInUse());
      playOn(room);
      room.toLobby([...room.players.values()].find((p) => room.teamOf(p)));
      room.start();
      playOn(room);
    });
  }
}

test('saving and loading changes nothing', () => {
  const file = readdirSync(dir).filter((name) => name.endsWith('.json')).sort().at(-1);
  for (const [title, data] of Object.entries(JSON.parse(readFileSync(new URL(file, dir), 'utf8')))) {
    const before = Room.restore(structuredClone(data));
    const after = Room.restore(JSON.parse(JSON.stringify(before.serialize())));
    assert.deepEqual(JSON.parse(JSON.stringify(after.serialize())), data, title);
    const views = (room) => [...room.players.values()].map((p) => room.view(p));
    assert.deepEqual(views(after), views(before), title);
  }
});

test('guesses after loading still end up in the history', () => {
  const data = JSON.parse(readFileSync(new URL('2027-01-01.json', dir), 'utf8'))['guessing, while the other one is ready'];
  const room = Room.restore(data);
  assert.equal(room.game.clue, room.game.history.at(-1));
});

test('settings that no longer exist are ignored, other formats refused', () => {
  const data = { ...new Room('TEST').serialize(), settings: { quality: 'superb', hats: true, pictures: 4 } };
  assert.deepEqual([Room.restore(data).settings.quality, Room.restore(data).settings.pictures, 'hats' in Room.restore(data).settings], ['bad', 4, false]);
  assert.throws(() => Room.restore({ ...data, format: 99 }), /unknown format/);
});
