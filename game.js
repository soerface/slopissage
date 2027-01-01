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
const MAX_SAVED = 60;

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
  /** After how many milliseconds without a sign of life a Slopkünstler can be replaced. */
  static patience = 120_000;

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

  // --- keeping a room over a restart ---

  /**
   * Everything about the room as plain JSON. Rooms saved by an older version have to work with every
   * newer one: `Room.restore` fills in what they don't have, and test/saved/ has examples of them.
   */
  serialize() {
    const { game: g } = this;
    return {
      format: 1,
      code: this.code,
      local: this.local,
      settings: this.settings,
      phase: this.phase,
      results: this.results,
      touched: this.touched,
      usedWords: [...this.usedWords],
      players: [...this.players].map(([token, { seen, ...player }]) => [token, { ...player, online: 0 }]),
      game: g && {
        ...g,
        cards: g.cards.map((c) => ({ ...c, marks: [...c.marks] })),
        // The clue that is being guessed is also the last one in the history.
        clue: g.history.includes(g.clue) ? g.history.indexOf(g.clue) : g.clue,
        saved: [...g.saved].map(([image, entry]) => [image, { ...entry, by: [...entry.by] }]),
      },
    };
  }

  static restore(data) {
    if (data.format !== 1) throw new Error(`unknown format ${data.format}`);
    const room = new Room(data.code);
    for (const [key, value] of Object.entries(data.settings)) {
      if (Object.hasOwn(SETTINGS, key) && SETTINGS[key].includes(value)) room.settings[key] = value;
    }
    room.local = data.local ?? false;
    room.phase = data.phase;
    room.results = data.results ?? [];
    room.touched = data.touched ?? Date.now();
    room.usedWords = new Set(data.usedWords);
    room.players = new Map(data.players.map(([token, player]) => [token, { votes: [], ...player, online: 0, seen: Date.now() }]));
    if (!data.game) return room;

    const clue = (c) => c && { images: [], image: null, guesses: [], rerollsLeft: 0, again: false, ready: null, wordsLeft: null, job: null, ...c };
    const history = data.game.history.map(clue);
    room.game = {
      next: null,
      critic: null,
      round: 0,
      ...data.game,
      cards: data.game.cards.map((c) => ({ ...c, marks: new Set(c.marks) })),
      history,
      clue: typeof data.game.clue === 'number' ? history[data.game.clue] : clue(data.game.clue),
      saved: new Map((data.game.saved ?? []).map(([image, entry]) => [image, { ...entry, by: new Set(entry.by) }])),
    };
    room.game.next = clue(room.game.next);
    return room;
  }

  /** Pictures that were ordered but not finished before the restart. */
  openJobs() {
    return [this.game?.clue?.job, this.game?.next?.job].filter((job) => job && this.wants(job));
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
    this.players.set(token, { id: newId(), name: clean, team: null, master: false, sawKey: false, online: 0, seen: Date.now(), votes: [] });
    return token;
  }

  /**
   * For playing on one computer: a window for both Slopkünstler, who can also click for the guessers,
   * and one for everyone who guesses. Each is a player in whichever team has the turn. Nameless, so that
   * nobody can take their seats through `join`. Returns their tokens.
   */
  makeLocal() {
    this.local = true;
    const add = (master) => {
      const token = newId();
      this.players.set(token, { id: newId(), name: '', team: null, master, shared: true, sawKey: master, online: 0, seen: Date.now(), votes: [] });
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
    // Whoever has seen the colours can't go back to guessing, but take a free seat of a Slopkünstler.
    if (running && (player.master || (player.sawKey && !master))) throw new GameError('Du kennst die Farben schon und kannst nicht mehr wechseln.');
    const current = master ? this.master(team) : null;
    if (current && current !== player) {
      if (current.online) throw new GameError('{name} ist hier schon Slopkünstler.', { name: current.name });
      if (running) current.team = null; // back later, they can only watch
      current.master = false;
    }
    if (running && player.team && player.team !== team) throw new GameError('Im laufenden Spiel kannst du das Team nicht wechseln.');
    player.team = team;
    player.master = master;
    player.votes = [];
    if (running && master) player.sawKey = true;
    this.unmark(player);
  }

  // --- replacing a Slopkünstler who has fallen asleep ---

  /** Some sign of life. Whoever shows one can't be replaced any more. */
  alive(player) {
    player.seen = Date.now();
    player.votes = [];
  }

  /**
   * Does everyone wait for this Slopkünstler, and for how long has there been no sign of life? Gives
   * 'asleep' if the others may replace them, 'drowsy' shortly before that, or else null.
   */
  sleep(player) {
    if (this.local || !player.master || this.phase === 'over') return null;
    const lobby = this.phase === 'lobby';
    if (!lobby && !(player.team === this.game.turn && ['clue', 'review'].includes(this.phase))) return null;
    const silence = Date.now() - player.seen;
    if (silence >= (player.online ? Room.patience : Room.patience / 6)) return 'asleep';
    return !lobby && silence >= Room.patience * 0.75 ? 'drowsy' : null;
  }

  /** Changes whenever `sleep` does for anyone. */
  sleepers() {
    return [...this.players.values()].map((p) => this.sleep(p) ?? '').join();
  }

  /** Who decides about `target`: everyone who is there, but during a game no watchers. */
  voters(target) {
    return [...this.players.values()].filter((p) => p !== target && p.online && (this.phase === 'lobby' || p.team));
  }

  /** Votes for replacing the Slopkünstler of a team, or takes the vote back. More than half of the voters are needed. */
  vote(player, team) {
    const target = this.master(team);
    if (!target || this.sleep(target) !== 'asleep') throw new GameError('Das geht nur, wenn sich der Slopkünstler lange nicht rührt.');
    const voters = this.voters(target);
    if (!voters.includes(player)) throw new GameError('Darüber stimmen nur die anderen Mitspieler ab.');
    if (target.votes.includes(player.id)) {
      target.votes = target.votes.filter((id) => id !== player.id);
      return;
    }
    target.votes.push(player.id);
    if (this.votesFor(target) * 2 <= voters.length) return;
    target.votes = [];
    target.team = null;
    target.master = false;
  }

  votesFor(target) {
    return this.voters(target).filter((p) => target.votes.includes(p.id)).length;
  }

  /** What the running game lacks to go on, e.g. after somebody has been replaced. */
  stuck() {
    return this.game && this.phase !== 'over' ? this.missing() : null;
  }

  /** The guessers' window on one computer is only for guessing. */
  mayManage(player) {
    if (player.shared && !player.master) throw new GameError('Dieses Fenster ist nur zum Raten da.');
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
      clue: null, // of the team that has the turn, see newClue
      next: null, // the clue that the other team's Slopkünstler prepares meanwhile
      history: [],
      saved: new Map(), // image -> { team, prompt, by (ids of the players) }, see `save`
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
    if (this.phase !== 'over' && !(player.shared && player.master) && !this.stuck()) throw new GameError('Das Spiel läuft noch.');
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

  /**
   * The team that a Slopkünstler works for. On one computer both share a window, which says it.
   * Whoever doesn't have the turn may prepare the next clue. Against the critic there is no other team.
   */
  artistTeam(player, team) {
    if (!player.master) throw new GameError(player.shared ? 'Dieses Fenster ist nur zum Raten da.' : 'Das darf nur der Slopkünstler.');
    if (!this.game || this.phase === 'over') throw new GameError('Das geht gerade nicht.');
    const own = player.shared ? (team ?? this.game.turn) : player.team;
    if (!['red', 'blue'].includes(own) || (this.duo && own !== 'red')) throw new GameError('Dieses Team gibt es nicht.');
    return own;
  }

  /** The clue a team is working on, if it is at that point: 'clue', 'painting' or 'review'. */
  clueAt(team, step) {
    const active = team === this.game.turn;
    const clue = active ? this.game.clue : this.game.next;
    if ((active ? this.phase : this.stepOf(clue)) !== step) throw new GameError('Das geht gerade nicht.');
    return clue;
  }

  stepOf(clue) {
    if (clue?.job) return 'painting';
    return clue?.images.length && !clue.again ? 'review' : 'clue';
  }

  /** Starts painting and returns the job; the caller paints and calls `painted` or `paintFailed`. */
  prompt(player, prompt, number, forTeam) {
    const team = this.artistTeam(player, forTeam);
    const before = this.clueAt(team, 'clue');
    const text = String(prompt ?? '').replace(/\s+/g, ' ').trim();
    if (!text) throw new GameError('Schreib erst einen Prompt.');
    if (text.length > MAX_PROMPT) throw new GameError('Höchstens {max} Zeichen.', { max: MAX_PROMPT });
    if (number === null || number === undefined) throw new GameError('Wähle noch die Anzahl der Wörter.');
    this.checkNumber(number);
    const open = this.settings.openWords ? [] : this.game.cards.filter((c) => !c.revealed);
    for (const card of open) {
      if (findForbidden(text, [card.word, ...card.forbidden])) {
        throw new GameError('„{word}“ liegt noch aus und darf nicht im Prompt stehen.', { word: card.word });
      }
    }
    const active = team === this.game.turn;
    const clue = {
      team,
      prompt: text,
      number,
      images: [],
      image: null, // the one that is shown
      guesses: [],
      rerollsLeft: before ? before.rerollsLeft : this.settings.rerolls,
      again: false, // prompting anew
      ready: null, // index of the picture to show as soon as the team has the turn
      wordsLeft: active ? null : this.left(team), // to notice whether a prepared clue still fits
      job: { id: newId(), team, prompt: text, quality: this.settings.quality, count: this.settings.pictures, images: [] },
    };
    if (active) {
      this.game.clue = clue;
      this.phase = 'painting';
    } else {
      this.game.next = clue;
    }
    return clue.job;
  }

  checkNumber(number) {
    if (!(Number.isInteger(number) && number >= 1 && number <= 9)) {
      throw new GameError('Die Anzahl muss zwischen 1 und 9 liegen.');
    }
  }

  /** Has the other team uncovered own words since this clue was prepared? */
  outdated(clue) {
    return clue.wordsLeft !== null && clue.wordsLeft !== this.left(clue.team);
  }

  clueOf(job) {
    if (!this.game || this.phase === 'over') return null;
    return [this.game.clue, this.game.next].find((clue) => clue?.job === job) ?? null;
  }

  wants(job) {
    return this.clueOf(job) !== null;
  }

  /** False if the game has moved on without this picture. */
  painted(job, images) {
    const clue = this.clueOf(job);
    if (!clue) return false;
    clue.job = null;
    clue.images = images;
    if (images.length === 1 && !clue.rerollsLeft) clue.ready = 0; // nothing to decide
    if (clue === this.game.clue) this.present(clue);
    return true;
  }

  /** Shows the picture if that is decided already, or else lets the Slopkünstler decide. */
  present(clue) {
    if (clue.ready !== null && !this.outdated(clue)) this.publish(clue, clue.images[clue.ready]);
    else this.phase = 'review';
  }

  paintFailed(job) {
    const clue = this.clueOf(job);
    if (!clue) return false;
    clue.job = null;
    if (clue === this.game.clue) this.phase = 'clue';
    return true;
  }

  reroll(player, forTeam) {
    const team = this.artistTeam(player, forTeam);
    const clue = this.clueAt(team, 'review');
    // Free if the other team has made the clue useless.
    if (!this.outdated(clue)) {
      if (!clue.rerollsLeft) throw new GameError('Du darfst nicht noch einmal prompten.');
      clue.rerollsLeft--;
    }
    // The clue stays, so that the prompt can be changed.
    clue.again = true;
    clue.ready = null;
    if (clue !== this.game.clue) return;
    if (this.duo) this.callCritic(1);
    else this.phase = 'clue';
  }

  /** Shows a picture, or decides on it for later. `number` corrects a prepared clue that is outdated. */
  show(player, index, forTeam, number) {
    const team = this.artistTeam(player, forTeam);
    const clue = this.clueAt(team, 'review');
    if (clue !== this.game.clue && index === null) {
      clue.ready = null;
      return;
    }
    const image = Number.isInteger(index) ? clue.images[index] : null;
    if (!image) throw new GameError('Wähle erst ein Bild aus.');
    if (clue !== this.game.clue) {
      clue.ready = index;
      return;
    }
    if (this.outdated(clue) && number !== undefined && number !== null) {
      this.checkNumber(number);
      clue.number = number;
    }
    this.publish(clue, image);
  }

  publish(clue, image) {
    clue.image = image;
    this.game.history.push(clue);
    this.phase = 'guess';
  }

  // --- pictures to remember ---

  /**
   * Gives a picture the player's heart, or takes it back. At the end everyone sees the pictures with
   * hearts. The Slopkünstler can also give them to pictures that nobody else has seen.
   */
  save(player, image) {
    if (player.shared && !player.master) throw new GameError('Dieses Fenster ist nur zum Raten da.');
    if (!this.game) throw new GameError('Das geht gerade nicht.');
    const { saved, clue, next, history } = this.game;
    const over = this.phase === 'over';
    const entry = saved.get(image);
    if (entry?.by.has(player.id)) {
      entry.by.delete(player.id);
      if (!entry.by.size && !over) saved.delete(image); // at the end others are looking at it
      return;
    }
    const known = player.master ? [clue, next, ...history] : history;
    const source = known.find((c) => c && [c.image, ...(player.master ? [...c.images, ...(c.job?.images ?? [])] : [])].includes(image));
    if (!source && !(entry && (over || player.master))) throw new GameError('Das Bild gibt es nicht mehr.');
    if (entry) {
      entry.by.add(player.id);
      return;
    }
    if (saved.size >= MAX_SAVED) throw new GameError('Mehr als {max} Bilder könnt ihr nicht merken.', { max: MAX_SAVED });
    saved.set(image, { team: source.team, prompt: source.prompt, by: new Set([player.id]) });
  }

  /** All pictures that may still be shown to somebody. */
  imagesInUse() {
    if (!this.game) return new Set();
    const { saved, clue, next, history } = this.game;
    const current = [clue, next].flatMap((c) => (!c ? [] : c.image ? [c.image] : [...c.images, ...(c.job?.images ?? [])]));
    return new Set([...saved.keys(), ...history.map((c) => c.image), ...current]);
  }

  // --- guessing ---

  mark(player, index) {
    this.need(player, 'guess', false);
    const card = this.openCard(index);
    // On one computer both windows show the same marks, so each can also take away the other's.
    if (player.shared && card.marks.size) card.marks.clear();
    else if (!card.marks.delete(player.id)) card.marks.add(player.id);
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
      if (g.next) this.takeOn(g.next);
    }
  }

  /** Goes on with the clue that was prepared while the other team had the turn. */
  takeOn(clue) {
    this.game.clue = clue;
    this.game.next = null;
    this.phase = this.stepOf(clue);
    if (this.phase === 'review') this.present(clue);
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
    this.game.next = null;
    this.game.cards.forEach((c) => c.marks.clear());
    if (this.game.duo) this.results.push({ won: winner === 'red', left: this.left('blue'), critic: this.settings.critic });
    this.phase = 'over';
  }

  need(player, phase, master) {
    if (this.phase !== phase) throw new GameError('Das geht gerade nicht.');
    if (this.teamOf(player) !== this.game.turn) throw new GameError('Dein Team ist gerade nicht dran.');
    if (player.shared) {
      if (master && !player.master) throw new GameError('Dieses Fenster ist nur zum Raten da.');
      return; // the Slopkünstler may also click for those who guess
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

  artistView(clue) {
    return {
      team: clue.team,
      step: this.stepOf(clue),
      prompt: clue.prompt,
      number: clue.number,
      image: clue.image,
      images: clue.job?.images ?? clue.images, // while painting: those done so far
      count: clue.job?.count ?? clue.images.length,
      ready: clue.ready,
      outdated: this.outdated(clue),
      rerollsLeft: clue.rerollsLeft,
    };
  }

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
      stuck: this.stuck(),
      drowsy: this.sleep(player) !== null && (this.phase !== 'lobby' || player.votes.length > 0),
      asleep: people.filter((p) => this.sleep(p) === 'asleep').map((p) => ({
        name: p.name,
        team: p.team,
        votes: this.votesFor(p),
        needed: Math.floor(this.voters(p).length / 2) + 1,
        canVote: this.voters(p).includes(player),
        voted: p.votes.includes(player.id),
      })),
      game: null,
    };
    if (!g) return view;

    const over = this.phase === 'over';
    const names = new Map(people.map((p) => [p.id, p.name]));
    const published = this.phase === 'guess' || over;
    view.game = {
      turn: g.turn,
      winner: g.winner,
      reason: g.reason,
      critic: g.duo ? { ...g.critic, next: this.criticCount() } : null,
      painting: g.clue?.job
        ? { done: g.clue.job.images.length, count: g.clue.job.count }
        : this.phase === 'review' ? { done: g.clue.images.length, count: g.clue.images.length } : null,
      left: { red: this.left('red'), blue: this.left('blue') },
      cards: g.cards.map((c) => ({
        word: c.word,
        revealed: c.revealed,
        kind: c.revealed || over || player.master ? c.kind : null,
        marks: [...c.marks].map((id) => names.get(id)).filter(Boolean),
        marked: player.shared ? c.marks.size > 0 : c.marks.has(player.id),
      })),
      // The Slopkünstler see what the other one does, everyone else only what is shown to them.
      clue: g.clue && player.master
        ? { ...this.artistView(g.clue), guessesLeft: this.guessesLeft(), guessed: g.clue.guesses.length }
        : g.clue && published
          ? {
              image: g.clue.image,
              number: g.clue.number,
              guessesLeft: this.guessesLeft(),
              guessed: g.clue.guesses.length,
              prompt: over ? g.clue.prompt : null,
            }
          : null,
      next: g.next && player.master ? this.artistView(g.next) : null,
      // Before the end only the Slopkünstler know that there are pictures that were never shown.
      saved: [...g.saved].filter(([image]) => over || player.master || g.history.some((c) => c.image === image)).map(([image, entry]) => ({
        image,
        team: entry.team,
        prompt: over || player.master ? entry.prompt : null,
        hearts: entry.by.size,
        by: [...entry.by].map((id) => names.get(id)).filter(Boolean),
        mine: entry.by.has(player.id),
      })),
      history: g.history.map((c) => ({
        team: c.team,
        image: c.image,
        number: c.number,
        guesses: c.guesses,
        prompt: over || player.master ? c.prompt : null,
      })),
    };
    return view;
  }
}
