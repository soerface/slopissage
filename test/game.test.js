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
  assert.equal(g.room.view(otherMaster).game.clue.prompt, 'qwertz'); // the artists know everything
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
  assert.throws(() => g.room.prompt(waiting, '', 1), /Prompt/); // may prepare, see below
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

test('on one computer both windows can guess, but only the artists prompt', () => {
  const room = new Room('TEST');
  room.settings.rerolls = 0;
  const { artists, guessers } = room.makeLocal();
  const [artist, guesser] = [room.players.get(artists), room.players.get(guessers)];
  room.start();
  for (let i = 0; i < 2; i++) {
    const turn = room.game.turn;
    assert.throws(() => room.prompt(guesser, 'qwertz', 1), /nur zum Raten/);
    room.painted(room.prompt(artist, 'qwertz', 1), ['img']);
    assert.throws(() => room.pass(guesser), /Mindestens/);
    const open = room.game.cards.findIndex((c) => !c.revealed);
    const marked = () => room.view(guesser).game.cards.filter((c) => c.marked).length;
    room.mark(artist, open);
    assert.equal(marked(), 1);
    room.mark(guesser, open); // takes away the mark of the other window
    assert.equal(marked(), 0);
    room.mark(guesser, open);
    const seen = JSON.stringify(room.view(guesser));
    assert.ok(!seen.includes('qwertz') && room.view(guesser).game.cards.every((c) => c.revealed || c.kind === null));
    assert.ok(room.view(artist).game.cards.every((c) => c.kind));
    room.reveal(i ? artist : guesser, room.game.cards.findIndex((c) => c.kind === 'neutral' && !c.revealed));
    assert.notEqual(room.game.turn, turn);
  }
  assert.throws(() => room.mayManage(guesser), /nur zum Raten/);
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
  assert.equal(findForbidden('a big band-aid!', ['band-aid']), 'band-aid');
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

const otherArtist = (g) => (g.turn() === 'red' ? g.p.blueMaster : g.p.redMaster);

test('the other artist prepares a clue, which is shown when the turn comes', () => {
  const g = started({ pictures: 2, rerolls: 1 });
  const artist = otherArtist(g);
  const team = artist.team;
  g.room.painted(g.room.prompt(g.master(), 'first', 3), ['a', 'b']);
  g.room.show(g.master(), 0);

  const job = g.room.prompt(artist, 'secret', 2);
  assert.equal(g.room.phase, 'guess');
  assert.equal(job.team, team);
  assert.throws(() => g.room.prompt(artist, 'again', 2), /gerade nicht/);
  assert.equal(g.room.view(artist).game.next.step, 'painting');
  g.room.painted(job, ['c', 'd']);
  assert.throws(() => g.room.show(artist, 5), /Bild/);
  g.room.show(artist, 1);
  for (const player of [g.p.red, g.p.blue, g.watcher]) {
    const view = g.room.view(player);
    assert.equal(view.game.next, null);
    assert.ok(!/secret|"c"|"d"/.test(JSON.stringify(view)));
  }

  g.room.reveal(g.guesser(), g.find('neutral'));
  assert.equal(g.turn(), team);
  assert.equal(g.room.phase, 'guess');
  assert.deepEqual([g.room.game.clue.image, g.room.game.clue.number, g.room.game.next], ['d', 2, null]);
});

test('work on a clue goes on wherever it is when the turn comes', () => {
  for (const [prepare, phase] of [
    [() => {}, 'clue'],
    [(room, artist) => room.prompt(artist, 'x', 1), 'painting'],
    [(room, artist) => room.painted(room.prompt(artist, 'x', 1), ['c', 'd']), 'review'],
    [(room, artist) => room.paintFailed(room.prompt(artist, 'x', 1)), 'clue'],
    [(room, artist) => {
      room.painted(room.prompt(artist, 'x', 1), ['c', 'd']);
      room.show(artist, 0);
      room.show(artist, null); // changed their mind
    }, 'review'],
    [(room, artist) => {
      room.painted(room.prompt(artist, 'x', 1), ['c', 'd']);
      room.reroll(artist);
    }, 'clue'],
  ]) {
    const g = started({ rerolls: 1 });
    g.room.painted(g.room.prompt(g.master(), 'first', 1), ['a']);
    g.room.show(g.master(), 0);
    prepare(g.room, otherArtist(g));
    g.room.reveal(g.guesser(), g.find('neutral'));
    assert.equal(g.room.phase, phase);
  }
});

test('a picture that is finished after the turn has come', () => {
  const g = started();
  g.clue(1);
  const job = g.room.prompt(otherArtist(g), 'x', 1);
  g.room.reveal(g.guesser(), g.find('neutral'));
  g.room.painted(job, ['c']);
  assert.deepEqual([g.room.phase, g.room.game.clue.image], ['guess', 'c']);
});

test('a prepared clue is not shown blindly after the other team has uncovered own words', () => {
  const g = started();
  const artist = otherArtist(g);
  g.clue(1);
  g.room.painted(g.room.prompt(artist, 'x', 3), ['c']);
  assert.equal(g.room.game.next.ready, 0);
  g.room.reveal(g.guesser(), g.find(artist.team));
  assert.equal(g.room.phase, 'review');
  assert.equal(g.room.view(artist).game.clue.outdated, true);
  g.room.reroll(artist); // free, although there are no rerolls
  g.room.painted(g.room.prompt(artist, 'y', 2), ['d']);
  assert.equal(g.room.phase, 'guess');

  const h = started();
  const other = otherArtist(h);
  h.clue(1);
  h.room.painted(h.room.prompt(other, 'x', 3), ['c']);
  h.room.reveal(h.guesser(), h.find(other.team));
  assert.throws(() => h.room.show(other, 0, undefined, 0), /Anzahl/);
  h.room.show(other, 0, undefined, 2);
  assert.equal(h.room.game.clue.number, 2);
});

test('the number of an ordinary clue stays as it was', () => {
  const g = started({ rerolls: 1 });
  g.clue(3);
  g.room.show(g.master(), 0, undefined, 1);
  assert.equal(g.room.game.clue.number, 3);
});

test('on one computer the shared window says for which team it works', () => {
  const room = new Room('TEST');
  const { artists, guessers } = room.makeLocal();
  const [artist, guesser] = [room.players.get(artists), room.players.get(guessers)];
  room.settings.rerolls = 0;
  room.start();
  const [first, second] = room.game.turn === 'red' ? ['red', 'blue'] : ['blue', 'red'];
  room.painted(room.prompt(artist, 'one', 1, first), ['a']);
  assert.throws(() => room.prompt(guesser, 'x', 1, second), /nur zum Raten/);
  assert.throws(() => room.prompt(artist, 'x', 1, 'green'), /Team/);
  room.painted(room.prompt(artist, 'two', 1, second), ['b']);
  assert.ok(!JSON.stringify(room.view(guesser)).includes('two'));
  room.reveal(artist, room.game.cards.findIndex((c) => c.kind === 'neutral'));
  assert.deepEqual([room.phase, room.game.clue.image], ['guess', 'b']);
});

test('nobody prepares for another team, or against the critic', () => {
  const g = started();
  g.clue(1);
  const artist = otherArtist(g);
  assert.equal(g.room.prompt(artist, 'x', 1, g.turn()).team, artist.team); // the claim is ignored
  const d = duo();
  d.clue(1);
  assert.throws(() => d.room.prompt(d.a, 'x', 1), /gerade nicht/);
  assert.throws(() => d.room.prompt(d.a, 'x', 1, 'blue'), /gerade nicht/);
});

test('the end of the game ends the work on the next clue', () => {
  const g = started();
  g.clue(1);
  const job = g.room.prompt(otherArtist(g), 'x', 1);
  g.room.reveal(g.guesser(), g.find('black'));
  assert.equal(g.room.wants(job), false);
  assert.equal(g.room.painted(job, ['c']), false);
});

test('pictures with a heart are shown to everyone at the end, also those that nobody has seen', () => {
  const g = started({ rerolls: 1 });
  const artist = g.master();
  const job = g.room.prompt(artist, 'masterpiece', 1);
  job.images.push('a');
  g.room.save(artist, 'a'); // already while the others are being painted
  g.room.painted(job, ['a', 'b']);
  g.room.save(artist, 'b');
  g.room.save(artist, 'b'); // no longer
  assert.throws(() => g.room.save(artist, 'nothing'), /gibt es nicht/);
  g.room.show(artist, 1);
  assert.deepEqual([...g.room.imagesInUse()].sort(), ['a', 'b']);
  assert.deepEqual(g.room.view(g.guesser()).game.saved, []);
  assert.ok(!JSON.stringify(g.room.view(g.watcher)).includes('masterpiece'));
  const liked = { image: 'a', team: artist.team, prompt: 'masterpiece', hearts: 1, by: [artist.name], mine: false };
  assert.deepEqual(g.room.view(otherArtist(g)).game.saved, [liked]);
  g.room.reveal(g.guesser(), g.find('black'));
  assert.deepEqual(g.room.view(g.watcher).game.saved, [liked]);
  g.room.toLobby(g.p.red);
  assert.equal(g.room.imagesInUse().size, 0);
});

test('guessers and watchers give hearts to what they have seen, and to nothing else', () => {
  const g = started({ rerolls: 1, pictures: 2 });
  const artist = g.master();
  const guesser = g.guesser();
  g.room.painted(g.room.prompt(artist, 'secret', 1), ['a', 'b']);
  assert.throws(() => g.room.save(guesser, 'a'), /gibt es nicht/); // not shown yet
  g.room.save(artist, 'b');
  g.room.show(artist, 0);
  assert.throws(() => g.room.save(guesser, 'b'), /gibt es nicht/); // not even if an artist has saved it
  g.room.save(guesser, 'a');
  g.room.save(g.watcher, 'a');
  const [seen, ...more] = g.room.view(guesser).game.saved;
  assert.deepEqual([seen.hearts, seen.by.sort(), seen.mine, seen.prompt, more], [2, [guesser.name, 'watcher'].sort(), true, null, []]);
  g.room.save(guesser, 'a');
  assert.equal(g.room.view(guesser).game.saved[0].hearts, 1);

  g.room.reveal(guesser, g.find('black'));
  g.room.save(guesser, 'b'); // now everyone knows it
  g.room.save(artist, 'b');
  g.room.save(guesser, 'b');
  assert.equal(g.room.view(g.watcher).game.saved.find((s) => s.image === 'b').hearts, 0); // stays while others look at it
});

test('the window on the big screen gives no hearts', () => {
  const room = new Room('TEST');
  const { artists, guessers } = room.makeLocal();
  room.start();
  room.painted(room.prompt(room.players.get(artists), 'x', 1), ['a']);
  assert.throws(() => room.save(room.players.get(guessers), 'a'), /nur zum Raten/);
  room.save(room.players.get(artists), 'a');
  assert.deepEqual(room.view(room.players.get(artists)).game.saved[0].by, []); // nameless, but counted
});

test('pictures nobody needs any more are not kept', () => {
  const g = started({ rerolls: 1 });
  g.room.painted(g.room.prompt(g.master(), 'x', 1), ['a', 'b']);
  assert.deepEqual([...g.room.imagesInUse()], ['a', 'b']);
  g.room.reroll(g.master());
  const job = g.room.prompt(g.master(), 'y', 1);
  job.images.push('c');
  assert.deepEqual([...g.room.imagesInUse()], ['c']);
  g.room.painted(job, ['c', 'd']);
  g.room.show(g.master(), 1);
  assert.deepEqual([...g.room.imagesInUse()], ['d']);
});

const fallAsleep = (player) => (player.seen = Date.now() - Room.patience);

test('a majority replaces a Slopkünstler who has fallen asleep', () => {
  const g = started();
  const artist = g.master();
  const team = artist.team;
  const guesser = g.guesser();
  const others = [...g.room.players.values()].filter((p) => p !== artist && p !== g.watcher);
  for (const p of g.room.players.values()) p.online = 1;
  assert.throws(() => g.room.vote(guesser, team), /lange nicht/); // still awake
  artist.seen = Date.now() - Room.patience * 0.8;
  assert.equal(g.room.view(artist).drowsy, true); // warned before anyone can vote
  assert.throws(() => g.room.vote(guesser, team), /lange nicht/);

  fallAsleep(artist);
  assert.throws(() => g.room.vote(g.watcher, team), /Mitspieler/);
  assert.throws(() => g.room.vote(artist, team), /Mitspieler/);
  g.room.vote(others[0], team);
  g.room.vote(others[0], team); // takes it back
  g.room.vote(others[0], team);
  assert.deepEqual(g.room.view(others[0]).asleep, [{ name: artist.name, team, votes: 1, needed: 2, canVote: true, voted: true }]);
  assert.equal(artist.master, true);
  g.room.vote(others[1], team);
  assert.deepEqual([artist.master, artist.team], [false, null]);

  assert.throws(() => g.room.sit(artist, team, false), /Farben/);
  g.room.sit(g.watcher, team, true);
  assert.equal(g.room.stuck(), null);
  g.room.prompt(g.watcher, 'qwertz', 1);
});

test('a sign of life ends the vote', () => {
  const g = started();
  const artist = g.master();
  fallAsleep(artist);
  g.room.vote(g.guesser(), artist.team);
  g.room.alive(artist);
  assert.deepEqual(artist.votes, []);
  assert.deepEqual(g.room.view(g.guesser()).asleep, []);
});

test('only whoever everyone waits for can be replaced', () => {
  const g = started();
  const waiting = otherArtist(g);
  fallAsleep(waiting);
  assert.throws(() => g.room.vote(g.guesser(), waiting.team), /lange nicht/); // not their turn
  g.clue();
  fallAsleep(g.master());
  assert.throws(() => g.room.vote(g.guesser(), g.turn()), /lange nicht/); // the others are guessing
  const local = new Room('TEST');
  const { artists } = local.makeLocal();
  local.start();
  assert.equal(local.sleep(local.players.get(artists)), null);
});

test('votes of people who have left do not count', () => {
  const g = started();
  const artist = g.master();
  const others = [...g.room.players.values()].filter((p) => p !== artist && p !== g.watcher);
  fallAsleep(artist);
  g.room.vote(others[0], artist.team);
  others[0].online = 0;
  g.room.vote(others[1], artist.team);
  assert.equal(artist.master, true); // one of two
  g.room.vote(others[2], artist.team);
  assert.equal(artist.master, false);
});

test('as a pair one vote is enough, and the game can be stopped if nobody is left to guess', () => {
  const g = duo();
  for (const p of [g.a, g.b]) p.online = 1;
  assert.throws(() => g.room.toLobby(g.b), /läuft noch/);
  fallAsleep(g.a);
  g.room.vote(g.b, 'red');
  assert.match(g.room.view(g.b).stuck, /Slopkünstler/);
  g.room.sit(g.a, 'red', true); // woke up and takes the free seat again
  assert.equal(g.room.stuck(), null);
  assert.throws(() => g.room.toLobby(g.b), /läuft noch/);
  fallAsleep(g.a);
  g.room.vote(g.b, 'red');
  g.room.sit(g.b, 'red', true);
  assert.match(g.room.stuck(), /Raten/);
  g.room.toLobby(g.b);
  assert.equal(g.room.phase, 'lobby');
});

test('in the lobby everyone who is there votes', () => {
  const room = new Room('TEST');
  const [a, b, c] = ['a', 'b', 'c'].map((name) => room.players.get(room.join(name)));
  for (const p of [a, b, c]) p.online = 1;
  room.sit(a, 'red', true);
  fallAsleep(a);
  assert.equal(room.view(a).drowsy, false); // nobody minds yet
  room.vote(b, 'red');
  assert.equal(room.view(a).drowsy, true);
  room.vote(c, 'red');
  room.sit(c, 'red', true);
  assert.equal(room.master('red'), c);
});

/** The desk and its big screen, and some people with their own devices. */
function mixed(...names) {
  const room = new Room('TEST');
  const { artists, guessers } = room.makeLocal();
  const [desk, screen] = [room.players.get(artists), room.players.get(guessers)];
  const people = names.map((name) => room.players.get(room.join(name)));
  for (const p of room.players.values()) p.online = 1;
  return { room, desk, screen, people, card: (kind) => room.game.cards.findIndex((c) => c.kind === kind && !c.revealed) };
}

/** Starts with the red team. */
function startRed(room) {
  for (;;) {
    room.start();
    if (room.game.turn === 'red') return;
    room.toRest();
  }
}

test('whoever prompts on their own device takes the seat from the desk', () => {
  const { room, desk, screen, people: [jonas], card } = mixed('Jonas');
  assert.deepEqual(room.seatsOf(desk), ['red', 'blue']);
  room.sit(jonas, 'blue', true);
  assert.deepEqual([room.seatsOf(desk), room.seatsOf(jonas)], [['red'], ['blue']]);
  assert.throws(() => room.sit(desk, 'blue', true), /Jonas/);
  assert.equal(room.missing(), null); // in front of the big screen they guess for both
  startRed(room);

  room.painted(room.prompt(desk, 'one', 1, 'blue'), ['a']); // whatever it claims, it has only red
  assert.equal(room.game.clue.team, 'red');
  room.show(desk, 0);
  room.painted(room.prompt(jonas, 'two', 1), ['b']);
  room.reveal(screen, card('neutral'));
  assert.equal(room.game.turn, 'blue');
  room.show(jonas, 0);
  room.reveal(screen, card('blue'));
  assert.ok(room.view(screen).game.cards.every((c) => c.revealed || c.kind === null));
});

test('the desk sees no colours if both prompt elsewhere', () => {
  const { room, desk, people: [a, b] } = mixed('A', 'B');
  room.sit(a, 'red', true);
  room.sit(b, 'blue', true);
  startRed(room);
  room.prompt(a, 'qwertz', 1).images.push('secret');
  const seen = JSON.stringify(room.view(desk));
  assert.ok(!seen.includes('qwertz') && !seen.includes('secret') && room.view(desk).game.cards.every((c) => c.kind === null));
  assert.throws(() => room.prompt(desk, 'x', 1, 'blue'), /nur der Slopkünstler/);
  assert.throws(() => room.sit(desk, 'red', true), /A ist hier/);
  a.online = 0;
  room.sit(desk, 'red', true); // somebody has to go on
  assert.ok(room.view(desk).game.cards.every((c) => c.kind));
  assert.equal(a.master, false);
});

test('nobody can take a seat at the desk during a game, unless it is gone', () => {
  const { room, desk, people: [a] } = mixed('A');
  room.start();
  assert.throws(() => room.sit(a, 'red', true), /Am Rechner/);
  desk.online = 0;
  room.sit(a, 'red', true);
  assert.deepEqual(room.seatsOf(desk), ['blue']);
});

test('the desk can stop a game only if nobody else plays along', () => {
  const { room, desk, people: [a] } = mixed('A');
  room.start();
  room.toLobby(desk); // someone who only watches doesn't count
  room.sit(a, 'red', false);
  room.start();
  assert.throws(() => room.toLobby(desk), /läuft noch/);
});

test('others can replace a desk that has fallen asleep', () => {
  const { room, desk, people: [a] } = mixed('A');
  room.sit(a, 'red', false);
  startRed(room);
  fallAsleep(desk);
  assert.deepEqual(room.view(a).asleep.map(({ team, needed }) => [team, needed]), [['red', 1]]); // the big screen has no say
  room.vote(a, 'red');
  assert.deepEqual(room.seatsOf(desk), ['blue']);
  assert.match(room.stuck(), /Slopkünstler/);
});

test('a big screen can join any room at any time', () => {
  const g = started({ rerolls: 0 });
  const screen = g.room.players.get(g.room.addScreen());
  screen.online = 1;
  g.clue(2);
  const turn = g.turn();
  const open = g.find('neutral');
  g.room.mark(g.guesser(), open);
  g.room.mark(screen, open);
  const marks = (player) => g.room.view(player).game.cards[open];
  assert.deepEqual(marks(g.guesser()).marks, [g.guesser().name, '']);
  g.room.mark(screen, open); // takes away only its own
  assert.deepEqual([marks(screen).marks, marks(screen).marked], [[g.guesser().name], false]);
  for (const act of [() => g.room.sit(screen, turn, true), () => g.room.prompt(screen, 'x', 1), () => g.room.save(screen, 'x')]) assert.throws(act, /nur zum Raten/);
  g.room.reveal(screen, open);
  assert.notEqual(g.turn(), turn); // and now it guesses for the others
  assert.equal(g.room.view(screen).you.team, g.turn());
  assert.throws(() => g.room.toLobby(screen), /läuft noch/);
});

test('with a big screen two Slopkünstler are enough, but it has to be there', () => {
  const room = new Room('TEST');
  const [a, b] = ['A', 'B'].map((name) => room.players.get(room.join(name)));
  room.sit(a, 'red', true);
  room.sit(b, 'blue', true);
  assert.match(room.missing(), /Raten/);
  const screen = room.players.get(room.addScreen());
  assert.match(room.missing(), /Raten/);
  screen.online = 1;
  room.start();
  screen.online = 0;
  assert.equal(room.stuck(), null); // it may only have lost the connection
});

test('big screens that are gone make room for new ones', () => {
  const room = new Room('TEST');
  const tokens = Array.from({ length: 5 }, () => room.addScreen());
  for (const p of room.players.values()) p.online = 1;
  assert.throws(() => room.addScreen(), /voll/);
  room.players.get(tokens[2]).online = 0;
  room.addScreen();
  assert.deepEqual([room.players.size, room.players.has(tokens[2])], [5, false]);
});

test('against the critic the desk or somebody else prompts', () => {
  const { room, desk, people: [a] } = mixed('A');
  room.set('mode', 'duo');
  assert.deepEqual(room.seatsOf(desk), ['red']);
  room.sit(a, 'red', true);
  assert.deepEqual(room.seatsOf(desk), []);
  room.start();
  room.prompt(a, 'x', 1);
});

test('whoever comes during a game watches without a name, and shows what they would choose', () => {
  const g = started({ rerolls: 0 });
  const [a, b] = [0, 1].map(() => g.room.players.get(g.room.watch()));
  a.online = b.online = 1;
  const open = g.find('neutral');
  assert.throws(() => g.room.mark(a, open), /gerade nicht/); // there is no picture yet
  g.clue(2);
  for (const p of [a, b, g.watcher]) g.room.mark(p, open);
  const card = (player) => g.room.view(player).game.cards[open];
  assert.deepEqual([card(g.guesser()).hints, card(g.guesser()).marks, card(g.guesser()).marked, card(a).marked], [3, [], false, true]);
  g.room.mark(b, open);
  assert.equal(card(g.master()).hints, 2);

  for (const act of [() => g.room.reveal(a, open), () => g.room.pass(a)]) assert.throws(act, /nicht dran/);
  assert.throws(() => g.room.sit(a, g.turn(), false, 'Eva'), /nächsten Runde/);
  assert.throws(() => g.room.sit(g.watcher, g.turn(), false), /nächsten Runde/);
  assert.equal(a.name, '');
  assert.ok(g.room.view(a).game.cards.every((c) => c.kind === null));
  assert.equal(g.room.view(a).visitors, 2);
  g.room.reveal(g.guesser(), open);
  assert.equal(card(a).hints, 0);
});

test('whoever has seen the colours gives no hints', () => {
  const g = started({ rerolls: 0 });
  const artist = g.master();
  artist.online = 0;
  g.room.sit(g.watcher, artist.team, true); // the first one can only watch now
  g.room.painted(g.room.prompt(g.watcher, 'qwertz', 1), ['img']);
  assert.equal(g.room.view(artist).you.mayHint, false);
  assert.throws(() => g.room.mark(artist, g.find('neutral')), /nicht dran/);
});

test('visitors need a name to join a team, but may not decide anything before', () => {
  const room = new Room('TEST');
  const anna = room.players.get(room.join('Anna'));
  const visitor = room.players.get(room.watch());
  assert.throws(() => room.mayDecide(visitor), /Namen/);
  assert.throws(() => room.sit(visitor, 'red', true), /Namen/);
  anna.online = 1;
  assert.throws(() => room.sit(visitor, 'red', true, ' anna '), /gibt es hier schon/);
  room.sit(visitor, 'red', true, 'Eva');
  assert.deepEqual([visitor.name, visitor.team], ['Eva', 'red']);
  room.mayDecide(visitor);

  anna.online = 0;
  const back = room.players.get(room.watch());
  room.sit(back, 'blue', false, 'Anna'); // on another device
  assert.deepEqual([...room.players.values()].map((p) => p.name), ['Eva', 'Anna']);
});

test('visitors take no place from the players, and make room for each other', () => {
  const room = new Room('TEST');
  const tokens = Array.from({ length: 50 }, () => room.watch());
  for (const p of room.players.values()) p.online = 1;
  assert.throws(() => room.watch(), /voll/);
  room.join('Anna');
  room.players.get(tokens[0]).online = 0;
  room.watch();
  assert.equal(room.players.has(tokens[0]), false);
});

test('visitors have no vote, and do not keep the desk from closing', () => {
  const { room, desk } = mixed();
  const visitor = room.players.get(room.watch());
  visitor.online = 1;
  assert.equal(room.company, false);
  assert.ok(!room.voters(desk).includes(visitor));
});

test('a game does not wait forever for the last one who could guess', () => {
  const g = started();
  const guesser = g.guesser();
  const mates = [...g.room.players.values()].filter((p) => p.team === guesser.team && !p.master);
  for (const p of mates) Object.assign(p, { online: 0, left: Date.now() });
  assert.equal(g.room.stuck(), null); // maybe the phone is only locked
  for (const p of mates) p.left = Date.now() - Room.patience;
  assert.match(g.room.stuck(), /Raten/);
  for (const p of mates) p.online = 1;
  assert.equal(g.room.stuck(), null);
});

test('a computer that joins later can do the same as one that was there first', () => {
  const room = new Room('TEST');
  const anna = room.players.get(room.join('Anna'));
  anna.online = 1;
  room.sit(anna, 'red', true);
  const { artists, guessers } = room.addDesk();
  const [desk, screen] = [room.players.get(artists), room.players.get(guessers)];
  assert.deepEqual(room.seatsOf(desk), ['blue']); // what is still free
  assert.match(room.missing(), /Raten/); // the big screen is not open yet
  desk.online = screen.online = 1;
  startRed(room);
  assert.ok(room.view(desk).game.cards.every((c) => c.kind));
  assert.ok(room.view(screen).game.cards.every((c) => c.kind === null));
  room.prompt(desk, 'x', 1);
  assert.equal(room.game.next.team, 'blue');
});

test('a computer that joins during a game sees no colours until it takes a seat', () => {
  const g = started();
  const desk = g.room.players.get(g.room.addDesk().artists);
  desk.online = 1;
  assert.deepEqual(g.room.seatsOf(desk), []);
  assert.ok(g.room.view(desk).game.cards.every((c) => c.kind === null));
  const artist = g.master();
  assert.throws(() => g.room.sit(desk, artist.team, true), /ist hier schon/);
  artist.online = 0;
  g.room.sit(desk, g.turn(), true);
  g.room.prompt(desk, 'qwertz', 1);
});

test('in the lobby everyone can go back to watching', () => {
  const { room, desk, people: [a] } = mixed('A');
  room.sit(a, 'red', true);
  room.sit(a, null, false);
  assert.deepEqual([a.team, a.master, a.name], [null, false, 'A']);
  assert.match(room.missing(), /Rot .* Slopkünstler/); // the desk has lost the seat and can take it again
  room.sit(desk, 'red', true);
  room.sit(desk, 'blue', false); // gives one back
  assert.deepEqual(room.seatsOf(desk), ['red']);
  room.sit(a, 'blue', true);
  room.start();
  assert.throws(() => room.sit(desk, 'red', false), /geht nicht/);
  assert.throws(() => room.sit(a, null, false), /Farben/);
});
