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
const MAX_SCREENS = 5;
const MAX_DESKS = 5;
const MAX_VISITORS = 50;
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
    const w = fold(word).split(/[^\p{L}\p{N}]+/u).join(' ');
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
    this.local = false; // opened with makeLocal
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
      players: [...this.players].map(([token, { seen, left, ...player }]) => [token, { ...player, online: 0 }]),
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
    room.players = new Map(data.players.map(([token, player]) => [token, {
      votes: [], ...(player.shared && player.master ? { seats: ['red', 'blue'] } : {}), ...player, online: 0, seen: Date.now(), left: Date.now(),
    }]));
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
    const { clean, same } = this.checkName(name);
    return same ?? this.add({ name: clean, master: false });
  }

  /** Returns the tidy name, and the token of whoever had it before. */
  checkName(name) {
    const clean = String(name ?? '').replace(/\s+/g, ' ').trim().slice(0, 20);
    if (!clean) throw new GameError('Bitte gib einen Namen ein.');
    const [same, owner] = [...this.players].find(([, p]) => p.name.toLowerCase() === clean.toLowerCase()) ?? [];
    if (owner?.online) throw new GameError('Den Namen gibt es hier schon.');
    if (!same && [...this.players.values()].filter((p) => p.name).length >= MAX_PLAYERS) throw new GameError('Der Raum ist voll.');
    return { clean, same };
  }

  add(more) {
    const token = newId();
    this.players.set(token, { id: newId(), name: '', team: null, sawKey: false, online: 0, seen: Date.now(), votes: [], ...more });
    return token;
  }

  remove(token) {
    this.unmark(this.players.get(token));
    this.players.delete(token);
  }

  /** Adds someone without a name. If there are too many of the kind, those who are gone make room. */
  addNameless(more, max, kind) {
    const same = [...this.players].filter(([, p]) => kind(p));
    if (same.length >= max) {
      const gone = same.find(([, p]) => !p.online);
      if (!gone) throw new GameError('Der Raum ist voll.');
      this.remove(gone[0]);
    }
    return this.add(more);
  }

  /** Someone who only watches, and needs no name for that. Returns the token. */
  watch() {
    return this.addNameless({ master: false }, MAX_VISITORS, (p) => this.isVisitor(p));
  }

  isVisitor(player) {
    return !player.shared && !player.name;
  }

  /** Gives a visitor a name, which they need to join a team. */
  introduce(player, name) {
    const { clean, same } = this.checkName(name);
    if (same) this.remove(same); // they are back, on another device
    player.name = clean;
  }

  /** Whoever watches can say which cards they would choose, unless they have seen the colours. */
  mayHint(player) {
    return !player.shared && !player.team && !player.sawKey;
  }

  /**
   * For playing in front of a big screen: a window at the computer, the desk, and one for the screen.
   * Each is a player in whichever team has the turn. At the desk sit the Slopkünstler, for a start of both
   * teams, until somebody takes a seat with an own device. They can also click for the guessers.
   * Returns the tokens.
   */
  makeLocal() {
    this.local = true;
    return this.pair(this.add({ shared: true, master: true, sawKey: true, seats: ['red', 'blue'] }), this.add({ shared: true, master: false }));
  }

  /** Another big screen, in any room and at any time. Returns its token. */
  addScreen() {
    return this.addNameless({ shared: true, master: false, guest: true }, MAX_SCREENS, (p) => p.guest && !p.master);
  }

  /**
   * A computer that joins later, with the same two windows as in `makeLocal`. Before a game its desk takes
   * the seats that are still free. Later it has to ask for them, as it would see the colours.
   */
  addDesk() {
    const free = this.phase === 'lobby' ? ['red', 'blue'].filter((team) => !this.master(team)) : [];
    const artists = this.addNameless({ shared: true, master: true, guest: true, seats: free }, MAX_DESKS, (p) => p.guest && p.master);
    return this.pair(artists, this.addScreen());
  }

  /** Lets a desk know which big screen belongs to the same computer. */
  pair(artists, guessers) {
    this.players.get(artists).screen = this.players.get(guessers).id;
    return { artists, guessers };
  }

  /** Is the big screen of this desk open? */
  hasScreen(desk) {
    return [...this.players.values()].some((p) => this.isScreen(p) && p.online > 0 && (desk.screen ? p.id === desk.screen : !p.guest));
  }

  isScreen(player) {
    return Boolean(player.shared && !player.master);
  }

  /** The teams that this player prompts for. */
  seatsOf(player) {
    if (!player.master) return [];
    return player.shared ? player.seats.filter((team) => !(this.duo && team === 'blue')) : [player.team];
  }

  /** Does anyone play along with an own device? */
  get company() {
    return [...this.players.values()].some((p) => p.name);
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
    return [...this.players.values()].find((p) => this.seatsOf(p).includes(team));
  }

  // --- lobby ---

  sit(player, team, master, name) {
    if (!['red', 'blue', null].includes(team)) throw new GameError('Dieses Team gibt es nicht.');
    this.mayManage(player);
    if (team === 'blue' && this.duo) throw new GameError('Zu zweit gibt es nur ein Team.');
    master = Boolean(master && team);
    const running = this.phase !== 'lobby' && this.phase !== 'over';
    if (player.shared && !master) { // the desk gives a seat back
      if (running || !team) throw new GameError('Das geht nicht.');
      return this.unseat(player, team);
    }
    // Whoever has seen the colours can't go back to guessing, but take a free seat of a Slopkünstler.
    if (running && !player.shared && (player.master || (player.sawKey && !master))) throw new GameError('Du kennst die Farben schon und kannst nicht mehr wechseln.');
    if (running && team && !master && !player.team) throw new GameError('Mitraten kannst du ab der nächsten Runde.');
    if (team && this.isVisitor(player)) this.introduce(player, name);
    const current = master ? this.master(team) : null;
    if (current && current !== player) {
      if (current.shared) {
        if (running && current.online) throw new GameError('Am Rechner sitzt hier schon ein Slopkünstler.');
      } else if (current.online) throw new GameError('{name} ist hier schon Slopkünstler.', { name: current.name });
      this.unseat(current, team, running); // back later, they can only watch
    }
    if (player.shared) {
      if (current !== player) player.seats = [...player.seats, team];
      player.sawKey = true;
      return;
    }
    if (running && player.team && player.team !== team) throw new GameError('Im laufenden Spiel kannst du das Team nicht wechseln.');
    player.team = team;
    player.master = master;
    player.votes = [];
    if (running && master) player.sawKey = true;
    this.unmark(player);
  }

  /** Takes the prompting for a team away from a Slopkünstler, and if they have to `leave` it the team as well. */
  unseat(player, team, leave) {
    player.votes = [];
    if (player.shared) {
      player.seats = player.seats.filter((seat) => seat !== team);
      return;
    }
    if (leave) player.team = null;
    player.master = false;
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
    const seats = this.seatsOf(player);
    const lobby = this.phase === 'lobby';
    if (!seats.length || this.phase === 'over') return null;
    if (player.shared && (lobby || !this.company)) return null; // in the lobby anyone can simply take the seat
    if (!lobby && !(seats.includes(this.game.turn) && ['clue', 'review'].includes(this.phase))) return null;
    const silence = Date.now() - player.seen;
    if (silence >= (player.online ? Room.patience : Room.patience / 6)) return 'asleep';
    return !lobby && silence >= Room.patience * 0.75 ? 'drowsy' : null;
  }

  /** Changes whenever `sleep` does for anyone. */
  sleepers() {
    return [...this.players.values()].map((p) => this.sleep(p) ?? '').join() + (this.stuck() ?? '');
  }

  /**
   * Who decides about `target`: everyone who is there, but during a game no watchers. Big screens only
   * if there is nobody else, as no one may be near enough to touch them.
   */
  voters(target) {
    const here = [...this.players.values()].filter((p) => p !== target && p.online && (p.team || p.shared || (this.phase === 'lobby' && p.name)));
    const people = here.filter((p) => !this.isScreen(p));
    return people.length ? people : here;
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
    this.unseat(target, team, true);
  }

  votesFor(target) {
    return this.voters(target).filter((p) => target.votes.includes(p.id)).length;
  }

  /** Lost for so long during a game that the others shouldn't have to wait any longer. */
  isGone(player) {
    return Boolean(!player.online && player.left && Date.now() - player.left >= Room.patience);
  }

  /** What the running game lacks to go on, e.g. after somebody has been replaced. */
  stuck() {
    return this.game && this.phase !== 'over' ? this.missing() : null;
  }

  /** The big screen is only for guessing. */
  mayManage(player) {
    if (this.isScreen(player)) throw new GameError('Dieses Fenster ist nur zum Raten da.');
  }

  /** Visitors leave the settings and the start to those who play. */
  mayDecide(player) {
    this.mayManage(player);
    if (this.isVisitor(player)) throw new GameError('Bitte gib einen Namen ein.');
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
    for (const p of this.players.values()) p.sawKey = this.seatsOf(p).length > 0;
    this.phase = 'clue';
  }

  missing() {
    // Whole sentences, as they are the keys for the translation.
    const red = ['red', 'Team Rot braucht noch einen Slopkünstler.', 'Team Rot braucht noch jemanden zum Raten.'];
    const blue = ['blue', 'Team Blau braucht noch einen Slopkünstler.', 'Team Blau braucht noch jemanden zum Raten.'];
    const pair = ['red', 'Ihr braucht noch einen Slopkünstler.', 'Ihr braucht noch jemanden zum Raten.'];
    for (const [team, noArtist, noGuesser] of this.settings.mode === 'duo' ? [pair] : [red, blue]) {
      if (!this.master(team)) return noArtist;
      // In front of a big screen people guess for every team. The one that belongs to the computer may still be closed.
      if (![...this.players.values()].some((p) => (p.shared ? this.isScreen(p) && (!p.guest || p.online || this.game) : p.team === team && !p.master && !(this.game && this.isGone(p))))) {
        return noGuesser;
      }
    }
    return null;
  }

  toLobby(player) {
    // At the desk they may stop as long as nobody else plays along.
    const alone = player.shared && player.master && ![...this.players.values()].some((p) => p.team);
    if (this.phase !== 'over' && !alone && !this.stuck()) throw new GameError('Das Spiel läuft noch.');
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
   * The team that a Slopkünstler works for. If both sit at the desk, that window says it.
   * Whoever doesn't have the turn may prepare the next clue. Against the critic there is no other team.
   */
  artistTeam(player, team) {
    this.mayManage(player);
    const seats = this.seatsOf(player);
    if (!seats.length) throw new GameError('Das darf nur der Slopkünstler.');
    if (!this.game || this.phase === 'over') throw new GameError('Das geht gerade nicht.');
    const own = seats.length > 1 ? (team ?? this.game.turn) : seats[0];
    if (!seats.includes(own)) throw new GameError('Dieses Team gibt es nicht.');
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
    this.mayManage(player);
    if (!this.game) throw new GameError('Das geht gerade nicht.');
    const { saved, clue, next, history } = this.game;
    const over = this.phase === 'over';
    const entry = saved.get(image);
    if (entry?.by.has(player.id)) {
      entry.by.delete(player.id);
      if (!entry.by.size && !over) saved.delete(image); // at the end others are looking at it
      return;
    }
    const artist = this.seatsOf(player).length > 0;
    const known = artist ? [clue, next, ...history] : history;
    const source = known.find((c) => c && [c.image, ...(artist ? [...c.images, ...(c.job?.images ?? [])] : [])].includes(image));
    if (!source && !(entry && (over || artist))) throw new GameError('Das Bild gibt es nicht mehr.');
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

  /** Chooses a card, or takes that back. Those who only watch can do this too, but never uncover it. */
  mark(player, index) {
    if (!this.mayHint(player) || this.phase !== 'guess') this.need(player, 'guess', false);
    const card = this.openCard(index);
    // The desk and the big screens show the same marks, so each can also take away the others'.
    const common = player.shared ? this.windowMarks(card) : [];
    if (common.length) common.forEach((id) => card.marks.delete(id));
    else if (!card.marks.delete(player.id)) card.marks.add(player.id);
  }

  /** Whose marks on a card were made at the desk or on a big screen. */
  windowMarks(card) {
    return [...this.players.values()].filter((p) => p.shared && card.marks.has(p.id)).map((p) => p.id);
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
      if (master) this.mayManage(player);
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
    const seats = this.seatsOf(player);
    const artist = seats.length > 0;
    const view = {
      code: this.code,
      local: this.local,
      duo: this.duo,
      results: this.results,
      phase: this.phase,
      settings: this.settings,
      you: { id: player.id, name: player.name, team, master: artist, seats, shared: Boolean(player.shared), desk: Boolean(player.shared && player.master), mayHint: this.mayHint(player), hasScreen: this.hasScreen(player) },
      visitors: people.filter((p) => this.isVisitor(p) && p.online).length,
      players: people.filter((p) => !this.isVisitor(p)).map((p) => ({ id: p.id, name: p.name, team: p.team, seats: this.seatsOf(p), shared: Boolean(p.shared), desk: Boolean(p.shared && p.master), online: p.online > 0 })),
      missing: this.phase === 'lobby' ? this.missing() : null,
      stuck: this.stuck(),
      drowsy: this.sleep(player) !== null && (this.phase !== 'lobby' || player.votes.length > 0),
      asleep: people.filter((p) => this.sleep(p) === 'asleep').map((p) => ({
        name: p.name,
        team: p.shared ? this.game.turn : p.team,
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
    // Windows have no name. That they marked something needs saying only if others could have done it.
    const guessers = new Set(people.filter((p) => p.team || (p.shared && this.company)).map((p) => p.id));
    const watchers = new Set(people.filter((p) => this.mayHint(p)).map((p) => p.id));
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
        kind: c.revealed || over || artist ? c.kind : null,
        marks: [...c.marks].filter((id) => guessers.has(id)).map((id) => names.get(id)), // '' for windows
        hints: [...c.marks].filter((id) => watchers.has(id)).length, // from those who watch
        marked: player.shared ? this.windowMarks(c).length > 0 : c.marks.has(player.id),
      })),
      // The Slopkünstler see what the other one does, everyone else only what is shown to them.
      clue: g.clue && artist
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
      next: g.next && artist ? this.artistView(g.next) : null,
      // Before the end only the Slopkünstler know that there are pictures that were never shown.
      saved: [...g.saved].filter(([image]) => over || artist || g.history.some((c) => c.image === image)).map(([image, entry]) => ({
        image,
        team: entry.team,
        prompt: over || artist ? entry.prompt : null,
        hearts: entry.by.size,
        by: [...entry.by].map((id) => names.get(id)).filter(Boolean),
        mine: entry.by.has(player.id),
      })),
      history: g.history.map((c) => ({
        team: c.team,
        image: c.image,
        number: c.number,
        guesses: c.guesses,
        prompt: over || artist ? c.prompt : null,
      })),
    };
    return view;
  }
}
