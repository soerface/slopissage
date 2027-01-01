// Writes rooms in all kinds of situations, as this version saves them: node scripts/save-rooms.js NAME
// Never change the files of older versions, they stand for rooms that people are playing in.
import { existsSync, writeFileSync } from 'node:fs';
import { Room } from '../game.js';

const [name] = process.argv.slice(2);
const file = new URL(`../test/saved/${name}.json`, import.meta.url);
if (!name || existsSync(file)) {
  console.error(name ? `${name}.json exists already` : 'usage: node scripts/save-rooms.js NAME');
  process.exit(1);
}

const assert = console.assert;
const saved = {};
function room(title, settings, play) {
  const r = new Room('TEST');
  if (settings.local) r.makeLocal();
  else {
    for (const n of ['Anna', 'Ben', 'Cem', 'Dana']) r.join(n);
  }
  const { local, ...others } = settings;
  for (const [key, value] of Object.entries(others)) r.set(key, value);
  const players = [...r.players.values()];
  if (!local) {
    r.sit(players[0], 'red', true);
    r.sit(players[1], 'red', false);
    if (settings.mode !== 'duo') {
      r.sit(players[2], 'blue', true);
      r.sit(players[3], 'blue', false);
    }
  }
  const artist = (team) => (local ? players[0] : players.find((p) => p.team === team && p.master));
  const guesser = (team) => (local ? players[0] : players.find((p) => p.team === team && !p.master));
  const tools = {
    r, artist, guesser,
    turn: () => r.game.turn,
    other: () => (r.game.turn === 'red' ? 'blue' : 'red'),
    card: (kind) => r.game.cards.findIndex((c) => c.kind === kind && !c.revealed),
    show(prompt) {
      r.painted(r.prompt(artist(r.game.turn), prompt, 2), [`${prompt}1`, `${prompt}2`]);
      r.show(artist(r.game.turn), 0);
    },
  };
  play(tools);
  saved[title] = r.serialize();
}

room('lobby', {}, () => {});
room('thinking', {}, ({ r }) => r.start());
room('painting', { pictures: 4 }, ({ r, artist, turn }) => {
  r.start();
  r.prompt(artist(turn()), 'snail', 2).images.push('one');
});
room('choosing', { pictures: 2, quality: 'worst', lang: 'en' }, ({ r, artist, turn }) => {
  r.start();
  r.painted(r.prompt(artist(turn()), 'snail', 2), ['one', 'two']);
});
room('guessing, while the other one is painting', { pictures: 2 }, ({ r, artist, guesser, turn, other, card, show }) => {
  r.start();
  show('snail');
  r.reveal(guesser(turn()), card(turn()));
  r.mark(guesser(turn()), card('neutral'));
  r.prompt(artist(other()), 'fox', 1).images.push('fox1');
});
room('guessing, while the other one is ready', { pictures: 2, openWords: false }, ({ r, artist, turn, other, show }) => {
  r.start();
  show('snail');
  r.painted(r.prompt(artist(other()), 'qwertz', 1), ['a', 'b']);
  r.show(artist(other()), 1);
});
room('critic', { mode: 'duo', critic: 'brutal' }, ({ r, guesser, card, show }) => {
  r.start();
  show('snail');
  r.reveal(guesser('red'), card('neutral'));
  r.criticStep();
});
room('over', { mode: 'duo' }, ({ r, artist, guesser, card, show }) => {
  r.start();
  show('snail');
  r.save(artist('red'), 'snail2');
  r.save(guesser('red'), 'snail1');
  r.reveal(guesser('red'), card('black'));
});
room('one computer', { local: true }, ({ r, artist, turn, other, show }) => {
  r.start();
  show('snail');
  r.prompt(artist(other()), 'fox', 1, other());
});

// Anna takes a seat from the desk, a second big screen and somebody without a name watch.
room('one computer and a phone', { local: true }, ({ r, artist, show, turn, card }) => {
  const anna = r.players.get(r.join('Anna'));
  r.sit(anna, 'blue', true);
  do {
    r.toRest();
    r.start();
  } while (turn() !== 'red');
  const screen = r.players.get(r.addScreen());
  show('snail');
  r.mark(screen, card('neutral'));
  r.mark(r.players.get(r.watch()), card('blue'));
  r.prompt(anna, 'fox', 1);
  assert(r.seatsOf(artist()).join() === 'red');
});

writeFileSync(file, `${JSON.stringify(saved, null, 1)}\n`);
console.log(Object.keys(saved).join('\n'));
