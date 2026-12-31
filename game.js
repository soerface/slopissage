// The rules, without any networking. Everything a player may know goes through `Room.view`.
import { randomBytes, randomInt } from 'node:crypto';
import { inGerman } from './public/i18n.js';
import { WORDS } from './words.js';

/** For the players. They see `text` in their own language, see public/i18n.js. */
export class GameError extends Error {
  constructor(text, params) {
    super(inGerman(text, params));
    this.text = text;
    this.params = params;
  }
}

export const DEFAULT_SETTINGS = { mode: 'teams', critic: 'strict', lang: 'de', quality: 'bad', pictures: 1, rerolls: 1, openWords: true };
const SETTINGS = { mode: ['teams', 'duo'], critic: ['mild', 'strict', 'brutal'], lang: ['de', 'en'], quality: ['good', 'bad', 'worst'], pictures: [1, 2, 4], rerolls: [0, 1, 3], openWords: [false, true] };

/** How many cards the critic uncovers after turn number `round`, from 0 on. */
const CRITIC = { mild: () => 1, strict: (round) => 1 + (round % 2), brutal: () => 2 };
export const QUIPS = [
  'Das hat mein Neffe schon besser gemalt. Er ist drei.',
  'Ich habe Kaffeeflecken mit mehr Ausdruck gesehen.',
  'Mutig. Falsch, aber mutig.',
  'Ist das Kunst oder kann das weg? Es kann weg.',
  'Wie viele Finger sind das? Nein, zählen Sie ruhig.',
  'Ich nenne es: Fensterkitt auf Bildschirm.',
  'Der Rahmen gefällt mir.',
  'Hängen Sie es bitte andersherum. Mit dem Gesicht zur Wand.',
  'Ein Werk, das Fragen aufwirft. Vor allem: Warum?',
  'Mein Beileid an die Grafikkarte.',
  'Früher mussten Künstler für so etwas noch leiden. Heute leide ich.',
  'Ich gebe zwei Sterne. Einen für das Licht im Saal.',
];

const MAX_PLAYERS = 30;
const MAX_PROMPT = 300;

const other = (team) => (team === 'red' ? 'blue' : 'red');
const newId = () => randomBytes(12).toString('base64url');

function shuffle(list) {
  const a = [...list];
  for (let i = a.length - 1; i > 0; i--) {
    const j = randomInt(i + 1);
    [a[i], a[j]] = [a[j], a[i]];
  }
  return a;
}

const fold = (s) =>
  s.toLowerCase().replaceAll('ß', 'ss').normalize('NFD').replace(/\p{M}/gu, '');

const ENDINGS = ['', 's', 'es', 'e', 'n', 'en', 'er', 'ern', 'ing', 'y'];

/** The first word that `prompt` gives away, or null. Compounds count for words of 5+ letters. */
export function findForbidden(prompt, words) {
  const tokens = fold(prompt).split(/[^\p{L}\p{N}]+/u).filter(Boolean);
  const text = ` ${tokens.join(' ')} `;
  for (const word of words) {
    const w = fold(word);
    const hit = w.includes(' ')
      ? text.includes(` ${w}`)
      : tokens.some((t) => (w.length >= 5 && t.includes(w)) || ENDINGS.some((e) => t === w + e));
    if (hit) return word;
  }
  return null;
}

export class Room {
  constructor(code) {
    this.code = code;
    this.players = new Map(); // token -> player
    this.settings = { ...DEFAULT_SETTINGS };
    this.phase = 'lobby'; // lobby, clue, painting, review, guess, over
    this.usedWords = new Set();
    this.game = null;
    this.results = []; // of the games against the critic
    this.local = false; // see makeLocal
    this.touched = Date.now();
  }

  /**
   * Returns the player's token. Whoever comes back without theirs (another device or browser) gets
   * the old seat by giving the same name.
   */
  join(name) {
    if (this.local) throw new GameError('In diesem Raum wird an einem Rechner gespielt.');
    const clean = String(name ?? '').replace(/\s+/g, ' ').trim().slice(0, 20);
    if (!clean) throw new GameError('Bitte gib einen Namen ein.');
    const same = [...this.players].find(([, p]) => p.name.toLowerCase() === clean.toLowerCase());
    if (same) {
      if (same[1].online) throw new GameError('Den Namen gibt es hier schon.');
      return same[0];
    }
    if (this.players.size >= MAX_PLAYERS) throw new GameError('Der Raum ist voll.');
    const token = newId();
    this.players.set(token, { id: newId(), name: clean, team: null, master: false, sawKey: false, online: 0 });
    return token;
  }

  /**
   * For playing on one computer: a window for both Slopkünstler, who also click for the guessers, and
   * one that only shows the game to them. Each is a player in whichever team has the turn. Nameless, so that nobody can take
   * their seats through `join`. Returns their tokens.
   */
  makeLocal() {
    this.local = true;
    const add = (master) => {
      const token = newId();
      this.players.set(token, { id: newId(), name: '', team: null, master, shared: true, sawKey: master, online: 0 });
      return token;
    };
    return { artists: add(true), guessers: add(false) };
  }

  teamOf(player) {
    return player.shared ? (this.game?.turn ?? null) : player.team;
  }

  /** Playing together against the critic, who has the blue words. */
  get duo() {
    return this.game ? this.game.duo : this.settings.mode === 'duo';
  }

  leaveBlue() {
    for (const p of this.players.values()) {
      if (p.team === 'blue') Object.assign(p, { team: null, master: false });
    }
  }

  master(team) {
    return [...this.players.values()].find((p) => p.team === team && p.master);
  }

  // --- lobby ---

  sit(player, team, master) {
    if (!['red', 'blue', null].includes(team)) throw new GameError('Dieses Team gibt es nicht.');
    if (this.local) throw new GameError('In diesem Raum wird an einem Rechner gespielt.');
    if (team === 'blue' && this.duo) throw new GameError('Zu zweit gibt es nur ein Team.');
    master = Boolean(master && team);
    const running = this.phase !== 'lobby' && this.phase !== 'over';
    // Whoever has seen the colours can't go back to guessing.
    if (running && player.sawKey) throw new GameError('Du kennst die Farben schon und kannst nicht mehr wechseln.');
    const current = master ? this.master(team) : null;
    if (current && current !== player) {
      if (current.online) throw new GameError('{name} ist hier schon Slopkünstler.', { name: current.name });
      if (running) current.team = null; // back later, they can only watch
      current.master = false;
    }
    if (running && player.team && player.team !== team) throw new GameError('Im laufenden Spiel kannst du das Team nicht wechseln.');
    player.team = team;
    player.master = master;
    if (running && master) player.sawKey = true;
    this.unmark(player);
  }

  /** The guessers' window on one computer only shows the game. */
  mayManage(player) {
    if (player.shared && !player.master) throw new GameError('Dieses Fenster zeigt das Spiel nur an.');
  }

  set(key, value) {
    if (this.phase !== 'lobby') throw new GameError('Einstellungen gehen nur in der Lobby.');
    if (!Object.hasOwn(SETTINGS, key) || !SETTINGS[key].includes(value)) throw new GameError('Diese Einstellung gibt es nicht.');
    this.settings[key] = value;
    if (key === 'mode' && this.duo) this.leaveBlue();
  }

  start() {
    if (this.phase !== 'lobby') throw new GameError('Das Spiel läuft schon.');
    const missing = this.missing();
    if (missing) throw new GameError(missing);

    const list = WORDS[this.settings.lang];
    let pool = list.filter((w) => !this.usedWords.has(w.word));
    if (pool.length < 25) {
      this.usedWords.clear();
      pool = list;
    }
    const words = shuffle(pool).slice(0, 25);
    words.forEach((w) => this.usedWords.add(w.word));

    const duo = this.settings.mode === 'duo';
    const first = duo || randomInt(2) ? 'red' : 'blue';
    const kinds = shuffle([
      ...Array(9).fill(first),
      ...Array(8).fill(other(first)),
      ...Array(7).fill('neutral'),
      'black',
    ]);
    this.game = {
      duo,
      round: 0,
      critic: null, // { pending, words, quip } once she has acted
      turn: first,
      cards: words.map((w, i) => ({
        word: w.word,
        forbidden: w.forbidden,
        kind: kinds[i],
        revealed: false,
        marks: new Set(),
      })),
      clue: null, // { team, prompt, number, images, image (the chosen one), guesses, rerollsLeft }
      job: null,
      history: [],
      winner: null,
      reason: null,
    };
    for (const p of this.players.values()) p.sawKey = p.master;
    this.phase = 'clue';
  }

  missing() {
    if (this.local) return null;
    // Whole sentences, as they are the keys for the translation.
    const red = ['red', 'Team Rot braucht noch einen Slopkünstler.', 'Team Rot braucht noch jemanden zum Raten.'];
    const blue = ['blue', 'Team Blau braucht noch einen Slopkünstler.', 'Team Blau braucht noch jemanden zum Raten.'];
    const pair = ['red', 'Ihr braucht noch einen Slopkünstler.', 'Ihr braucht noch jemanden zum Raten.'];
    for (const [team, noArtist, noGuesser] of this.settings.mode === 'duo' ? [pair] : [red, blue]) {
      if (!this.master(team)) return noArtist;
      if (![...this.players.values()].some((p) => p.team === team && !p.master)) {
        return noGuesser;
      }
    }
    return null;
  }

  toLobby(player) {
    // On one computer nobody is left behind when the artists stop.
    if (this.phase !== 'over' && !(player.shared && player.master)) throw new GameError('Das Spiel läuft noch.');
    if (!this.teamOf(player)) throw new GameError('Das entscheiden die Teams.');
    if (this.duo && this.phase === 'over') this.swapRoles();
    this.phase = 'lobby';
    this.game = null;
  }

  /** Stops everything that is still going on. */
  toRest() {
    this.phase = 'lobby';
    this.game = null;
  }

  /** Two players take turns in being the Slopkünstler. */
  swapRoles() {
    const team = [...this.players.values()].filter((p) => p.team === 'red');
    if (team.length === 2) for (const p of team) p.master = !p.master;
  }

  // --- the clue ---

  /** Starts painting and returns the job; the caller paints and calls `painted` or `paintFailed`. */
  prompt(player, prompt, number) {
    this.need(player, 'clue', true);
    const text = String(prompt ?? '').replace(/\s+/g, ' ').trim();
    if (!text) throw new GameError('Schreib erst einen Prompt.');
    if (text.length > MAX_PROMPT) throw new GameError('Höchstens {max} Zeichen.', { max: MAX_PROMPT });
    if (number === null || number === undefined) throw new GameError('Wähle noch die Anzahl der Wörter.');
    if (!(Number.isInteger(number) && number >= 1 && number <= 9)) {
      throw new GameError('Die Anzahl muss zwischen 1 und 9 liegen.');
    }
    const open = this.settings.openWords ? [] : this.game.cards.filter((c) => !c.revealed);
    for (const card of open) {
      if (findForbidden(text, [card.word, ...card.forbidden])) {
        throw new GameError('„{word}“ liegt noch aus und darf nicht im Prompt stehen.', { word: card.word });
      }
    }
    const g = this.game;
    const rerollsLeft = g.clue ? g.clue.rerollsLeft : this.settings.rerolls;
    g.clue = { team: g.turn, prompt: text, number, images: [], image: null, guesses: [], rerollsLeft };
    return this.paint();
  }

  paint() {
    this.phase = 'painting';
    this.game.job = { id: newId(), prompt: this.game.clue.prompt, quality: this.settings.quality, count: this.settings.pictures, images: [] };
    return this.game.job;
  }

  /** False if the game has moved on without this picture. */
  painted(job, images) {
    if (this.game?.job !== job) return false;
    this.game.job = null;
    this.game.clue.images = images;
    this.phase = 'review';
    if (images.length === 1 && !this.game.clue.rerollsLeft) this.publish(images[0]);
    return true;
  }

  paintFailed(job) {
    if (this.game?.job !== job) return false;
    this.game.job = null;
    this.phase = 'clue';
    return true;
  }

  reroll(player) {
    this.need(player, 'review', true);
    if (!this.game.clue.rerollsLeft) throw new GameError('Du darfst nicht noch einmal prompten.');
    this.game.clue.rerollsLeft--;
    // The clue stays, so that the prompt can be changed.
    if (this.duo) this.callCritic(1);
    else this.phase = 'clue';
  }

  show(player, index) {
    this.need(player, 'review', true);
    const image = Number.isInteger(index) ? this.game.clue.images[index] : null;
    if (!image) throw new GameError('Wähle erst ein Bild aus.');
    this.publish(image);
  }

  publish(image) {
    this.game.clue.image = image;
    this.game.history.push(this.game.clue);
    this.phase = 'guess';
  }

  // --- guessing ---

  mark(player, index) {
    this.need(player, 'guess', false);
    const card = this.openCard(index);
    if (!card.marks.delete(player.id)) card.marks.add(player.id);
  }

  reveal(player, index) {
    this.need(player, 'guess', false);
    const card = this.openCard(index);
    const g = this.game;
    card.revealed = true;
    card.marks.clear();
    g.clue.guesses.push({ word: card.word, kind: card.kind });

    if (card.kind === 'black') return this.end(other(g.turn), 'black');
    for (const team of ['red', 'blue']) {
      if (!this.left(team)) return this.end(team, this.duo && team === 'blue' ? 'critic' : 'words');
    }
    if (card.kind !== g.turn || this.guessesLeft() === 0) this.nextTurn();
  }

  pass(player) {
    this.need(player, 'guess', false);
    if (!this.game.clue.guesses.length) throw new GameError('Mindestens ein Wort müsst ihr raten.');
    this.nextTurn();
  }

  guessesLeft() {
    const { number, guesses } = this.game.clue;
    return number + 1 - guesses.length;
  }

  left(team) {
    return this.game.cards.filter((c) => c.kind === team && !c.revealed).length;
  }

  nextTurn() {
    const g = this.game;
    g.clue = null;
    g.cards.forEach((c) => c.marks.clear());
    if (g.duo) {
      this.callCritic(this.criticCount());
      g.round++;
    } else {
      g.turn = other(g.turn);
      this.phase = 'clue';
    }
  }

  // --- the critic ---

  criticCount() {
    return CRITIC[this.settings.critic](this.game.round);
  }

  callCritic(count) {
    const last = this.game.critic?.quip;
    const quips = QUIPS.filter((q) => q !== last);
    this.game.critic = { pending: Math.min(count, this.left('blue')), words: [], quip: quips[randomInt(quips.length)] };
    this.phase = 'critic';
  }

  /** She uncovers one card. The caller repeats this, slowly, while the phase is 'critic'. */
  criticStep() {
    const { critic, cards } = this.game;
    const own = cards.filter((c) => c.kind === 'blue' && !c.revealed);
    const card = own[randomInt(own.length)];
    card.revealed = true;
    critic.words.push(card.word);
    critic.pending--;
    if (!this.left('blue')) this.end('blue', 'critic');
    else if (!critic.pending) this.phase = 'clue';
  }

  end(winner, reason) {
    this.game.winner = winner;
    this.game.reason = reason;
    this.game.cards.forEach((c) => c.marks.clear());
    if (this.game.duo) this.results.push({ won: winner === 'red', left: this.left('blue'), critic: this.settings.critic });
    this.phase = 'over';
  }

  need(player, phase, master) {
    if (this.phase !== phase) throw new GameError('Das geht gerade nicht.');
    if (this.teamOf(player) !== this.game.turn) throw new GameError('Dein Team ist gerade nicht dran.');
    if (player.shared) {
      if (!player.master) throw new GameError('Dieses Fenster zeigt das Spiel nur an.');
      return;
    }
    if (player.master !== master) {
      throw new GameError(master ? 'Das darf nur der Slopkünstler.' : 'Slopkünstler raten nicht mit.');
    }
  }

  openCard(index) {
    const card = Number.isInteger(index) ? this.game.cards[index] : null;
    if (!card || card.revealed) throw new GameError('Diese Karte ist schon aufgedeckt.');
    return card;
  }

  unmark(player) {
    this.game?.cards.forEach((c) => c.marks.delete(player.id));
  }

  // --- what one player gets to see ---

  view(player) {
    const g = this.game;
    const people = [...this.players.values()];
    const team = this.teamOf(player);
    const view = {
      code: this.code,
      local: this.local,
      duo: this.duo,
      results: this.results,
      phase: this.phase,
      settings: this.settings,
      you: { id: player.id, name: player.name, team, master: player.master, shared: Boolean(player.shared) },
      players: people.map((p) => ({ id: p.id, name: p.name, team: p.team, master: p.master, shared: Boolean(p.shared), online: p.online > 0 })),
      missing: this.phase === 'lobby' ? this.missing() : null,
      game: null,
    };
    if (!g) return view;

    const over = this.phase === 'over';
    const names = new Map(people.map((p) => [p.id, p.name]));
    const ownClue = player.master && team === g.clue?.team;
    const published = this.phase === 'guess' || over;
    view.game = {
      turn: g.turn,
      winner: g.winner,
      reason: g.reason,
      critic: g.duo ? { ...g.critic, next: this.criticCount() } : null,
      painting: g.job
        ? { done: g.job.images.length, count: g.job.count }
        : this.phase === 'review' ? { done: g.clue.images.length, count: g.clue.images.length } : null,
      left: { red: this.left('red'), blue: this.left('blue') },
      cards: g.cards.map((c) => ({
        word: c.word,
        revealed: c.revealed,
        kind: c.revealed || over || player.master ? c.kind : null,
        marks: [...c.marks].map((id) => names.get(id)).filter(Boolean),
        marked: player.shared ? c.marks.size > 0 : c.marks.has(player.id),
      })),
      clue: g.clue && (published || ownClue)
        ? {
            image: g.clue.image,
            images: ownClue ? (g.job?.images ?? g.clue.images) : null, // while painting: those done so far
            number: g.clue.number,
            guessesLeft: this.guessesLeft(),
            guessed: g.clue.guesses.length,
            prompt: ownClue || over ? g.clue.prompt : null,
            rerollsLeft: ownClue ? g.clue.rerollsLeft : null,
          }
        : null,
      history: g.history.map((c) => ({
        team: c.team,
        image: c.image,
        number: c.number,
        guesses: c.guesses,
        prompt: over || (player.master && (player.shared || team === c.team)) ? c.prompt : null,
      })),
    };
    return view;
  }
}
