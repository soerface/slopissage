import test from 'node:test';
import assert from 'node:assert/strict';
import { Room, findForbidden } from '../game.js';
import { WORDS } from '../words.js';

function started(settings = {}) {
  const room = new Room('TEST');
  Object.assign(room.settings, { rerolls: 0, openWords: false }, settings);
  const p = {};
  for (const team of ['red', 'blue']) {
    for (const master of [true, false]) {
      const player = room.players.get(room.join(`${team} ${master}`));
      player.online = 1;
      room.sit(player, team, master);
      p[team + (master ? 'Master' : '')] = player;
    }
  }
  const watcher = room.players.get(room.join('watcher'));
  room.start();
  const turn = () => room.game.turn;
  return {
    room, p, watcher, turn,
    master: () => p[`${turn()}Master`],
    guesser: () => p[turn()],
    find: (kind) => room.game.cards.findIndex((c) => c.kind === kind && !c.revealed),
    clue(number = 2) {
      room.painted(room.prompt(this.master(), 'qwertz', number), ['img']);
    },
  };
}

test('board has 9, 8, 7 and 1 cards and the team with 9 starts', () => {
  const { room, turn } = started();
  const count = (kind) => room.game.cards.filter((c) => c.kind === kind).length;
  assert.equal(count(turn()), 9);
  assert.equal(count(turn() === 'red' ? 'blue' : 'red'), 8);
  assert.equal(count('neutral'), 7);
  assert.equal(count('black'), 1);
  assert.equal(new Set(room.game.cards.map((c) => c.word)).size, 25);
});

test('needs both teams complete', () => {
  const room = new Room('TEST');
  room.sit(room.players.get(room.join('a')), 'red', true);
  assert.throws(() => room.start(), /Rot braucht/);
});

test('guessers never see the colours or the prompt, before the end', () => {
  const g = started();
  g.clue();
  for (const player of [g.p.red, g.p.blue, g.watcher]) {
    const json = JSON.stringify(g.room.view(player));
    assert.ok(!json.includes('qwertz'));
    assert.ok(g.room.view(player).game.cards.every((c) => c.kind === null));
  }
  const otherMaster = g.turn() === 'red' ? g.p.blueMaster : g.p.redMaster;
  assert.ok(!JSON.stringify(g.room.view(otherMaster)).includes('qwertz'));
  assert.ok(g.room.view(g.master()).game.cards.every((c) => c.kind));

  g.room.reveal(g.guesser(), g.find('black'));
  assert.equal(g.room.phase, 'over');
  assert.equal(g.room.view(g.watcher).game.history[0].prompt, 'qwertz');
});

test('number plus one guesses, then the other team', () => {
  const g = started();
  const first = g.turn();
  g.clue(1);
  g.room.reveal(g.guesser(), g.find(first));
  assert.equal(g.turn(), first);
  g.room.reveal(g.guesser(), g.find(first));
  assert.notEqual(g.turn(), first);
  assert.equal(g.room.phase, 'clue');
});

test('a wrong card ends the turn, passing needs one guess', () => {
  const g = started();
  const first = g.turn();
  g.clue();
  assert.throws(() => g.room.pass(g.guesser()), /Mindestens/);
  g.room.reveal(g.guesser(), g.find('neutral'));
  assert.notEqual(g.turn(), first);
});

test('finding all words wins, also when the other team does it', () => {
  const g = started();
  const first = g.turn();
  g.clue(9);
  for (let i = 0; i < 9; i++) g.room.reveal(g.guesser(), g.find(first));
  assert.equal(g.room.game.winner, first);

  const h = started();
  const second = h.turn() === 'red' ? 'blue' : 'red';
  h.room.game.cards.filter((c) => c.kind === second).slice(1).forEach((c) => (c.revealed = true));
  h.clue();
  h.room.reveal(h.guesser(), h.find(second));
  assert.equal(h.room.game.winner, second);
});

test('only the right people may act', () => {
  const g = started();
  const waiting = g.turn() === 'red' ? g.p.blueMaster : g.p.redMaster;
  assert.throws(() => g.room.prompt(waiting, 'x', 1), /nicht dran/);
  assert.throws(() => g.room.prompt(g.guesser(), 'x', 1), /Slopkünstler/);
  g.clue();
  assert.throws(() => g.room.reveal(g.master(), 0), /raten nicht/);
  assert.throws(() => g.room.reveal(g.watcher, 0), /nicht dran/);
});

test('whoever saw the colours cannot guess later', () => {
  const g = started();
  const team = g.turn();
  const old = g.master();
  assert.throws(() => g.room.sit(old, team, false), /Farben/);
  assert.throws(() => g.room.sit(g.watcher, team, true), /schon/);
  old.online = 0;
  g.room.sit(g.watcher, team, true);
  assert.equal(g.room.master(team), g.watcher);
  assert.throws(() => g.room.sit(old, team, false), /Farben/);
});

test('rerolls hide the picture until it is shown', () => {
  const g = started({ rerolls: 1 });
  g.clue();
  assert.equal(g.room.phase, 'review');
  assert.equal(g.room.view(g.guesser()).game.clue, null);
  assert.throws(() => g.room.show(g.master(), 1), /Bild/);
  g.room.reroll(g.master());
  g.clue();
  assert.equal(g.room.phase, 'guess');
  assert.equal(g.room.game.history.length, 1);
});

test('settings of a running game cannot be changed', () => {
  const g = started();
  for (const [key, value] of [['lang', 'en'], ['quality', 'good'], ['pictures', 4]]) {
    assert.throws(() => g.room.set(key, value), /Lobby/);
  }
});

test('settings only take known values', () => {
  const room = new Room('TEST');
  for (const [key, value] of [['quality', { size: 4096 }], ['pictures', 100], ['steps', 50], ['constructor', 1], ['mode', null]]) {
    assert.throws(() => room.set(key, value), /gibt es nicht/);
  }
});

test('on one computer the artists play for everyone, the other window only shows', () => {
  const room = new Room('TEST');
  room.settings.rerolls = 0;
  const { artists, guessers } = room.makeLocal();
  const [artist, guesser] = [room.players.get(artists), room.players.get(guessers)];
  room.start();
  for (let i = 0; i < 2; i++) {
    const turn = room.game.turn;
    assert.throws(() => room.prompt(guesser, 'qwertz', 1), /nur an/);
    room.painted(room.prompt(artist, 'qwertz', 1), ['img']);
    assert.throws(() => room.reveal(guesser, 0), /nur an/);
    room.mark(artist, room.game.cards.findIndex((c) => !c.revealed));
    assert.equal(room.view(guesser).game.cards.filter((c) => c.marked).length, 1);
    const seen = JSON.stringify(room.view(guesser));
    assert.ok(!seen.includes('qwertz') && room.view(guesser).game.cards.every((c) => c.revealed || c.kind === null));
    assert.ok(room.view(artist).game.cards.every((c) => c.kind));
    room.reveal(artist, room.game.cards.findIndex((c) => c.kind === 'neutral' && !c.revealed));
    assert.notEqual(room.game.turn, turn);
  }
  assert.throws(() => room.join('Besuch'), /einem Rechner/);
  assert.throws(() => room.mayManage(guesser), /nur an/);
  room.mayManage(artist);
});

test('on one computer the artists can stop a running game', () => {
  const room = new Room('TEST');
  const { artists, guessers } = room.makeLocal();
  room.start();
  const job = room.prompt(room.players.get(artists), 'qwertz', 1);
  assert.throws(() => room.toLobby(room.players.get(guessers)), /läuft noch/);
  room.toLobby(room.players.get(artists));
  assert.equal(room.phase, 'lobby');
  assert.equal(room.painted(job, ['img']), false);
});

function duo(settings = {}) {
  const room = new Room('TEST');
  const [a, b] = ['a', 'b'].map((name) => room.players.get(room.join(name)));
  for (const [key, value] of Object.entries({ mode: 'duo', rerolls: 0, ...settings })) room.set(key, value);
  room.sit(a, 'red', true);
  room.sit(b, 'red', false);
  room.start();
  return {
    room, a, b,
    clue: (n = 9) => room.painted(room.prompt(a, 'qwertz', n), ['img']),
    find: (kind) => room.game.cards.findIndex((c) => c.kind === kind && !c.revealed),
    critic() {
      let cards = 0;
      for (; room.phase === 'critic'; cards++) room.criticStep();
      return cards;
    },
  };
}

test('against the critic there are 9 own words, and she uncovers hers after each turn', () => {
  for (const [critic, expected] of [['mild', [1, 1, 1]], ['strict', [1, 2, 1]], ['brutal', [2, 2, 2]]]) {
    const g = duo({ critic });
    assert.equal(g.room.left('red'), 9);
    for (const cards of expected) {
      assert.equal(g.room.view(g.a).game.critic.next, cards);
      g.clue();
      g.room.reveal(g.b, g.find('neutral'));
      assert.equal(g.room.phase, 'critic');
      assert.throws(() => g.room.prompt(g.a, 'x', 1), /gerade nicht/);
      assert.equal(g.critic(), cards);
      assert.equal(g.room.game.turn, 'red');
    }
  }
});

test('the critic wins with her last card, whoever uncovers it', () => {
  const g = duo({ critic: 'brutal' });
  for (let i = 0; i < 4; i++) {
    g.clue();
    g.room.reveal(g.b, g.find('neutral'));
    g.critic();
  }
  assert.deepEqual([g.room.phase, g.room.game.winner, g.room.game.reason], ['over', 'blue', 'critic']);

  const h = duo();
  h.room.game.cards.filter((c) => c.kind === 'blue').slice(1).forEach((c) => (c.revealed = true));
  h.clue();
  h.room.reveal(h.b, h.find('blue'));
  assert.equal(h.room.game.reason, 'critic');
  assert.deepEqual(h.room.results, [{ won: false, left: 0, critic: 'strict' }]);
});

test('winning against the critic counts her covered cards, then the roles change', () => {
  const g = duo();
  g.clue();
  for (let i = 0; i < 9; i++) g.room.reveal(g.b, g.find('red'));
  assert.deepEqual(g.room.results, [{ won: true, left: 8, critic: 'strict' }]);
  g.room.toLobby(g.a);
  assert.deepEqual([g.a.master, g.b.master], [false, true]);
});

test('a new prompt gives the critic a card but keeps the clue', () => {
  const g = duo({ rerolls: 1 });
  g.clue(3);
  g.room.reroll(g.a);
  assert.equal(g.critic(), 1);
  assert.equal(g.room.phase, 'clue');
  assert.equal(g.room.view(g.a).game.clue.prompt, 'qwertz');
  assert.ok(!JSON.stringify(g.room.view(g.b)).includes('qwertz'));
  assert.equal(g.room.view(g.a).game.critic.next, 1); // no turn has passed
  g.clue(3);
  assert.equal(g.room.phase, 'guess');
});

test('there is no blue team against the critic', () => {
  const room = new Room('TEST');
  const a = room.players.get(room.join('a'));
  room.sit(a, 'blue', true);
  room.set('mode', 'duo');
  assert.equal(a.team, null);
  assert.throws(() => room.sit(a, 'blue', true), /nur ein Team/);
});

test('only the chosen one of several pictures gets out', () => {
  const g = started({ pictures: 2 });
  const job = g.room.prompt(g.master(), 'qwertz', 1);
  assert.equal(job.count, 2);
  job.images.push('first');
  assert.deepEqual(g.room.view(g.master()).game.clue.images, ['first']);
  assert.deepEqual(g.room.view(g.guesser()).game.painting, { done: 1, count: 2 });
  assert.ok(!JSON.stringify(g.room.view(g.guesser())).includes('first'));
  g.room.painted(job, ['first', 'second']);
  assert.equal(g.room.phase, 'review');
  assert.deepEqual(g.room.view(g.master()).game.clue.images, ['first', 'second']);
  const waiting = g.room.view(g.guesser());
  assert.deepEqual(waiting.game.painting, { done: 2, count: 2 });
  assert.ok(!/first|second/.test(JSON.stringify(waiting)));
  assert.throws(() => g.room.reroll(g.master()), /nicht noch einmal/);
  g.room.show(g.master(), 1);
  const json = JSON.stringify(g.room.view(g.guesser()));
  assert.ok(json.includes('second') && !json.includes('first'));
});

test('a picture for an abandoned game is dropped, a failed one can be retried', () => {
  const g = started();
  const job = g.room.prompt(g.master(), 'qwertz', 1);
  assert.throws(() => g.room.prompt(g.master(), 'again', 1));
  g.room.paintFailed(job);
  assert.equal(g.room.phase, 'clue');
  const second = g.room.prompt(g.master(), 'qwertz', 1);
  g.room.end('red', 'words');
  g.room.toLobby(g.p.red);
  assert.equal(g.room.painted(second, ['img']), false);
  assert.equal(g.room.phase, 'lobby');
});

test('nobody can stop a running game, watchers not even a finished one', () => {
  const g = started();
  for (const player of [g.watcher, g.p.red, g.p.redMaster]) assert.throws(() => g.room.toLobby(player), /läuft noch/);
  g.clue();
  g.room.reveal(g.guesser(), g.find('black'));
  assert.throws(() => g.room.toLobby(g.watcher), /Teams/);
  g.room.toLobby(g.p.blue);
  assert.equal(g.room.phase, 'lobby');
});

test('the same name gets an absent player back, but not a present one', () => {
  const g = started();
  const [token] = [...g.room.players].find(([, p]) => p === g.p.red);
  assert.throws(() => g.room.join('red false'), /schon/);
  g.p.red.online = 0;
  assert.equal(g.room.join('Red False'), token);
});

test('the number has to be chosen', () => {
  const g = started();
  for (const n of [null, undefined, 0, 10, 1.5, 'inf']) assert.throws(() => g.room.prompt(g.master(), 'qwertz', n), /Anzahl/);
});

test('open words can be allowed', () => {
  const g = started({ openWords: true });
  g.room.prompt(g.master(), g.room.game.cards[0].word, 1);
  assert.equal(g.room.phase, 'painting');
});

test('open words are forbidden with all their meanings', () => {
  const g = started();
  const card = g.room.game.cards[0];
  for (const word of card.forbidden) {
    assert.throws(() => g.room.prompt(g.master(), `a big ${word}!`, 1), /liegt noch aus/);
  }
});

test('findForbidden', () => {
  assert.equal(findForbidden('Zwei ÄPFEL', ['Apfel']), 'Apfel');
  assert.equal(findForbidden('three dogs', ['Hund', 'dog']), 'dog');
  assert.equal(findForbidden('Feuerwehrauto', ['Feuer']), 'Feuer');
  assert.equal(findForbidden('a red traffic light', ['traffic light']), 'traffic light');
  assert.equal(findForbidden('spring in a teapot', ['ring', 'tea', 'pot']), null);
  assert.equal(findForbidden('a grumpy wizard', ['king']), null);
});

test('the word lists are long, without duplicates, and fit on the cards', () => {
  for (const list of Object.values(WORDS)) {
    assert.ok(list.length >= 250);
    assert.equal(new Set(list.map((w) => w.word.toLowerCase())).size, list.length);
    for (const { word, forbidden } of list) {
      assert.match(word, /^\p{Lu}\p{L}{1,12}$/u);
      assert.ok(forbidden.length >= 2 && forbidden.every((w) => w && w === w.trim()), word);
    }
  }
});

test('the board has words of the chosen language, and new ones in the next round', () => {
  for (const lang of ['de', 'en']) {
    const g = started({ lang });
    const known = new Set(WORDS[lang].map((w) => w.word));
    const first = g.room.game.cards.map((c) => c.word);
    assert.ok(first.every((w) => known.has(w)));
    g.room.end('red', 'words');
    g.room.toLobby(g.p.red);
    g.room.start();
    assert.ok(g.room.game.cards.every((c) => !first.includes(c.word)));
  }
});
