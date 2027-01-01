import { createServer } from 'node:http';
import { readFileSync } from 'node:fs';
import { readFile } from 'node:fs/promises';
import { createHash, randomBytes, randomInt, timingSafeEqual } from 'node:crypto';
import { GameError, Room } from './game.js';
import { Limit, clientKey } from './limits.js';
import { Metrics } from './metrics.js';
import { Store } from './store.js';
import { Studio } from './studio.js';
import { painterToken } from './token.js';

const HOST = process.env.HOST ?? '127.0.0.1';
const PORT = Number(process.env.PORT ?? 8765);
const ROOM_LIFETIME = 12 * 60 * 60 * 1000;
const MAX_ROOMS = 500;
const MAX_STREAMS = 100; // per client; a party behind one router counts as one
const MAX_PICTURE = 3_000_000;
const IMAGE_MEMORY = Number(process.env.IMAGE_MEMORY_MB ?? 256) * 1_000_000;
const TRUST_PROXY = process.env.TRUST_PROXY === '1';
const CRITIC_DELAY = Number(process.env.CRITIC_DELAY ?? 2200);

const FILES = {
  '/': ['index.html', 'text/html; charset=utf-8'],
  '/app.js': ['app.js', 'text/javascript; charset=utf-8'],
  '/style.css': ['style.css', 'text/css; charset=utf-8'],
  '/gallery.js': ['gallery.js', 'text/javascript; charset=utf-8'],
  '/zip.js': ['zip.js', 'text/javascript; charset=utf-8'],
  '/i18n.js': ['i18n.js', 'text/javascript; charset=utf-8'],
  '/sounds.js': ['sounds.js', 'text/javascript; charset=utf-8'],
  '/vendor/qrcode.mjs': ['vendor/qrcode.mjs', 'text/javascript; charset=utf-8'],
  '/icon.svg': ['icon.svg', 'image/svg+xml'],
};

// Changes with everything that the browsers load. Pages from before an update reload themselves.
const VERSION = createHash('sha256')
  .update(Object.values(FILES).map(([file]) => readFileSync(new URL(`public/${file}`, import.meta.url), 'base64')).join())
  .digest('hex').slice(0, 12);

const HEADERS = {
  'content-security-policy': "default-src 'self'; img-src 'self' data: blob:; object-src 'none'; base-uri 'none'; form-action 'self'; frame-ancestors 'none'",
  'x-content-type-options': 'nosniff',
  'referrer-policy': 'no-referrer',
};

const rooms = new Map(); // code -> Room
const streams = new Map(); // code -> Map(response -> player)
const images = new Map(); // id -> { type, data, code }, oldest first
let imageBytes = 0;

const store = new Store(process.env.DATA_DIR);
const changed = new Set(); // rooms that are not saved yet

const metrics = new Metrics();
const studio = new Studio(metrics);
const TOKEN = painterToken({ create: true });

const HOUR = 60 * 60 * 1000;
const limits = {
  rooms: new Limit(30, HOUR),
  joins: new Limit(120, HOUR / 6), // a visit asks for the room first, so it counts twice
  requests: new Limit(600, HOUR / 60),
};
const streamsOf = new Map(); // client -> number of open streams

class Refused extends GameError {}

function allow(limit, client) {
  if (limits[limit].take(client)) return;
  metrics.refused.add(1, { limit });
  throw new Refused('Das war etwas viel auf einmal. Versuch es später noch einmal.');
}

metrics.gauge('slopissage_painter_online', 'Is a painter there?', () => studio.open);
metrics.gauge('slopissage_painting', 'Pictures being painted right now.', () => studio.active.size);
metrics.gauge('slopissage_queue_length', 'Pictures waiting for a painter.', () => studio.queue.length);
metrics.gauge('slopissage_rooms', 'Open rooms.', () => rooms.size);
metrics.gauge('slopissage_connections', 'Connected windows.', () => [...streams.values()].reduce((sum, s) => sum + s.size, 0));
metrics.gauge('slopissage_image_bytes', 'Memory used by pictures.', () => imageBytes);

/** `lang` is the language of whoever opens it, and the first choice for the words on the table. */
function newRoom(lang) {
  if (rooms.size >= MAX_ROOMS) throw new GameError('Gerade sind zu viele Räume offen.');
  const letters = 'ABCDEFGHJKLMNPQRSTUVWXYZ';
  let code;
  do code = Array.from({ length: 4 }, () => letters[randomInt(letters.length)]).join('');
  while (rooms.has(code));
  const room = new Room(code);
  if (lang === 'de' || lang === 'en') room.set('lang', lang);
  rooms.set(code, room);
  streams.set(code, new Map());
  metrics.rooms.add(1);
  changed.add(room);
  return room;
}

function broadcast(room) {
  changed.add(room);
  for (const [res, player] of streams.get(room.code) ?? []) send(res, 'state', { ...room.view(player), open: studio.open, version: VERSION });
}

const send = (res, event, data) => res.write(`event: ${event}\ndata: ${JSON.stringify(data)}\n\n`);

function keepImage(id, image, saved = false) {
  images.set(id, image);
  imageBytes += image.data.length;
  if (!saved) store.saveImage(id, image);
  for (const old of images.keys()) {
    if (imageBytes <= IMAGE_MEMORY) break;
    dropImage(old);
  }
}

function dropImage(id) {
  const image = images.get(id);
  if (!image) return;
  imageBytes -= image.data.length;
  store.removeImage(id, image.code);
  images.delete(id);
}

/** Forgets the pictures of a room that nobody can see any more. */
function tidyImages(room) {
  const used = room.imagesInUse();
  for (const [id, image] of images) if (image.code === room.code && !used.has(id)) dropImage(id);
}

/** Lets the critic uncover her cards one by one, slowly enough to be seen. */
function runCritic(room) {
  if (room.phase !== 'critic' || room.criticTimer) return;
  room.criticTimer = setTimeout(() => {
    room.criticTimer = null;
    if (room.phase !== 'critic') return;
    room.criticStep();
    broadcast(room);
    runCritic(room);
  }, CRITIC_DELAY);
}

function forgetRoom(room) {
  room.toRest();
  tidyImages(room);
  rooms.delete(room.code);
  streams.delete(room.code);
  changed.delete(room);
  store.removeRoom(room.code);
}

/** Tells all windows to close and forgets the room. */
function closeRoom(room) {
  const listeners = [...streams.get(room.code).keys()];
  forgetRoom(room);
  for (const res of listeners) {
    send(res, 'quit', null);
    res.end();
  }
}

async function paintJob(room, job) {
  const ids = job.images;
  for (let i = ids.length; i < job.count; i++) {
    if (!room.wants(job)) break; // the game has ended
    try {
      const picture = await studio.paint(job.prompt, job.quality, () => room.wants(job));
      const id = randomBytes(16).toString('base64url');
      keepImage(id, { ...picture, code: room.code });
      ids.push(id);
    } catch (error) {
      console.error('no picture:', error.message);
      break; // go on with those that worked
    }
    if (ids.length < job.count) broadcast(room);
  }
  if (!room.wants(job)) return tidyImages(room);
  if (ids.length) {
    room.painted(job, ids);
    tidyImages(room);
  } else {
    room.paintFailed(job);
    for (const [res, player] of streams.get(room.code) ?? []) {
      if (room.seatsOf(player).includes(job.team)) send(res, 'problem', 'Die Bild-KI antwortet nicht. Versuch es gleich noch einmal.');
    }
  }
  broadcast(room);
}

const ACTIONS = {
  alive: () => {}, // every action but `ping` is a sign of life
  vote: (room, player, { team }) => room.vote(player, team),
  ping: () => {}, // is the room still there?
  sit: (room, player, { team, master, name }) => room.sit(player, team, master, name),
  set: (room, player, { key, value }) => {
    room.mayDecide(player);
    room.set(key, value);
  },
  start: (room, player) => {
    room.mayDecide(player);
    room.start();
    metrics.games.add(1, { mode: room.game.duo ? 'duo' : 'teams', local: room.local });
  },
  lobby: (room, player) => {
    const stopped = room.phase !== 'over';
    room.toLobby(player);
    if (!stopped) return;
    for (const [res, other] of streams.get(room.code) ?? []) if (other !== player) send(res, 'stopped', { name: player.name });
  },
  prompt: (room, player, { prompt, number, team }) => {
    if (!studio.open) throw new GameError('Das Atelier hat gerade geschlossen, niemand kann malen.');
    if (studio.full) {
      metrics.refused.add(1, { limit: 'queue' });
      throw new GameError('Im Atelier ist gerade zu viel los. Versuch es in einer Minute noch einmal.');
    }
    paintJob(room, room.prompt(player, prompt, number, team));
  },
  reroll: (room, player, { team }) => room.reroll(player, team),
  show: (room, player, { picture, team, number }) => room.show(player, picture, team, number),
  save: (room, player, { image }) => room.save(player, image),
  mark: (room, player, { card }) => room.mark(player, card),
  reveal: (room, player, { card }) => room.reveal(player, card),
  pass: (room, player) => room.pass(player),
  quit: (room, player) => {
    // The room ends for everyone, so only the desk can do that, and only if nobody else is there.
    if (!(player.shared && player.master) || room.company) throw new GameError('Das geht nicht.');
    closeRoom(room);
  },
};

async function readBody(req, max) {
  const chunks = [];
  let length = 0;
  for await (const chunk of req) {
    length += chunk.length;
    if (length > max) throw new GameError('Zu viele Daten.');
    chunks.push(chunk);
  }
  return Buffer.concat(chunks);
}

async function readJson(req) {
  const body = await readBody(req, 10_000);
  try {
    const data = JSON.parse(body);
    if (data && typeof data === 'object') return data;
  } catch {}
  throw new GameError('Ungültige Anfrage.');
}

function reply(res, status, data, type = 'application/json') {
  res.writeHead(status, { 'content-type': type, 'cache-control': 'no-cache' });
  res.end(type === 'application/json' ? JSON.stringify(data) : data);
}

function listen(res, room, player, client) {
  const open = streamsOf.get(client) ?? 0;
  if (open >= MAX_STREAMS) {
    metrics.refused.add(1, { limit: 'streams' });
    return reply(res, 429, { error: 'Zu viele offene Fenster.' });
  }
  streamsOf.set(client, open + 1);
  res.writeHead(200, { 'content-type': 'text/event-stream', 'cache-control': 'no-cache', 'x-accel-buffering': 'no' });
  const listeners = streams.get(room.code);
  listeners.set(res, player);
  player.online++;
  broadcast(room);
  res.on('close', () => {
    listeners.delete(res);
    if (streamsOf.get(client) > 1) streamsOf.set(client, streamsOf.get(client) - 1);
    else streamsOf.delete(client);
    player.online--;
    player.left = Date.now();
    broadcast(room);
  });
}

const sha256 = (text) => createHash('sha256').update(text).digest();

/** The painters' side, see studio.js. */
async function handlePainter(req, res, path) {
  if (!timingSafeEqual(sha256(req.headers.authorization ?? ''), sha256(`Bearer ${TOKEN}`))) {
    return reply(res, 401, { error: 'wrong token' });
  }
  if (req.method === 'GET' && path === '/api/painter/next') {
    const gone = new AbortController();
    res.on('close', () => gone.abort());
    const job = await studio.next(gone.signal);
    if (job) return reply(res, 200, job);
    res.writeHead(204);
    return res.end();
  }
  const id = path.match(/^\/api\/painter\/jobs\/([\w-]+)$/)?.[1];
  if (req.method === 'POST' && id) {
    const body = await readBody(req, MAX_PICTURE);
    return reply(res, 200, { wanted: studio.deliver(id, req.headers['content-type'] === 'image/png' ? body : null) });
  }
  return reply(res, 404, { error: 'not found' });
}

async function handle(req, res) {
  const url = new URL(req.url, 'http://localhost');
  const path = url.pathname;
  for (const [name, value] of Object.entries(HEADERS)) res.setHeader(name, value);
  if (path.startsWith('/api/painter/')) return handlePainter(req, res, path);

  const client = clientKey(req, TRUST_PROXY);
  if (path.startsWith('/api/')) allow('requests', client);

  if (req.method === 'GET' && Object.hasOwn(FILES, path)) {
    const [file, type] = FILES[path];
    const content = await readFile(new URL(`public/${file}`, import.meta.url), path === '/' ? 'utf8' : null);
    return reply(res, 200, path === '/' ? content.replace('VERSION', VERSION) : content, type);
  }
  if (req.method === 'GET' && path.startsWith('/img/')) {
    const image = images.get(path.slice(5));
    if (!image) return reply(res, 404, { error: 'Das Bild gibt es nicht mehr.' });
    res.writeHead(200, { 'content-type': image.type, 'cache-control': 'private, max-age=86400, immutable' });
    return res.end(image.data);
  }
  if (req.method === 'GET' && path === '/api/status') return reply(res, 200, { open: studio.open });
  if (req.method === 'POST' && path === '/api/rooms') {
    allow('rooms', client);
    const { name, local, lang } = await readJson(req);
    if (local === true) {
      const room = newRoom(lang);
      return reply(res, 200, { code: room.code, ...room.makeLocal() });
    }
    const probe = new Room('');
    probe.join(name); // don't open a room for an invalid name
    const room = newRoom(lang);
    return reply(res, 200, { code: room.code, token: room.join(name) });
  }

  const match = path.match(/^\/api\/rooms\/([A-Z]{4})\/(peek|join|events|act)$/);
  if (!match) return reply(res, 404, { error: 'Nicht gefunden.' });
  if (['peek', 'join'].includes(match[2])) allow('joins', client); // also for wrong codes, so that nobody can try them all
  const room = rooms.get(match[1]);
  if (!room) return reply(res, 404, { error: 'Diesen Raum gibt es nicht (mehr).' });
  // Whether a game is running, to ask for a name only if it is needed.
  if (match[2] === 'peek' && req.method === 'GET') return reply(res, 200, { running: room.phase !== 'lobby' });
  room.touched = Date.now();

  if (match[2] === 'join' && req.method === 'POST') {
    const { name, desk, screen, watch } = await readJson(req);
    const tokens = desk === true ? room.addDesk() : { token: screen === true ? room.addScreen() : watch === true ? room.watch() : room.join(name) };
    broadcast(room);
    return reply(res, 200, { code: room.code, ...tokens });
  }
  if (match[2] === 'events' && req.method === 'GET') {
    const player = room.players.get(url.searchParams.get('token'));
    if (!player) return reply(res, 403, { error: 'Du bist nicht in diesem Raum.' });
    return listen(res, room, player, client);
  }
  if (match[2] === 'act' && req.method === 'POST') {
    const { token, type, ...args } = await readJson(req);
    const player = room.players.get(token);
    if (!player) return reply(res, 403, { error: 'Du bist nicht in diesem Raum.' });
    if (!Object.hasOwn(ACTIONS, type)) throw new GameError('Das geht nicht.');
    if (type !== 'ping') room.alive(player);
    ACTIONS[type](room, player, args);
    tidyImages(room);
    broadcast(room);
    runCritic(room);
    return reply(res, 200, {});
  }
  return reply(res, 405, { error: 'Nicht erlaubt.' });
}

const server = createServer((req, res) => {
  handle(req, res).catch((error) => {
    const expected = error instanceof GameError;
    if (!expected) console.error(error);
    if (!res.headersSent) reply(res, error instanceof Refused ? 429 : expected ? 400 : 500, expected ? { error: error.text, params: error.params } : { error: 'Da ist etwas kaputtgegangen.' });
    else res.end();
  });
});

setInterval(() => {
  for (const listeners of streams.values()) for (const res of listeners.keys()) res.write(': ping\n\n');
}, 25_000).unref();

setInterval(() => {
  for (const [code, room] of [...rooms]) {
    if (streams.get(code).size || Date.now() - room.touched < ROOM_LIFETIME) continue;
    forgetRoom(room);
  }
}, 60_000).unref();

if (process.env.PATIENCE_SECONDS) Room.patience = Number(process.env.PATIENCE_SECONDS) * 1000;
const sleepers = new WeakMap(); // room -> who was asleep the last time
setInterval(() => {
  for (const room of rooms.values()) {
    const now = room.sleepers();
    if (sleepers.has(room) && sleepers.get(room) !== now) broadcast(room);
    sleepers.set(room, now);
  }
}, 2000).unref();

let wasOpen = studio.open;
setInterval(() => {
  if (studio.open === wasOpen) return;
  wasOpen = studio.open;
  console.log(wasOpen ? 'a painter is here' : 'no painter any more');
  for (const room of rooms.values()) broadcast(room);
}, 1000).unref();

// On a port of its own, which must not be public.
if (process.env.METRICS_PORT) {
  createServer((req, res) => reply(res, 200, metrics.text(), 'text/plain; version=0.0.4')).listen(
    Number(process.env.METRICS_PORT),
    process.env.METRICS_HOST ?? HOST,
  );
}

function saveRooms() {
  for (const room of changed) if (rooms.get(room.code) === room) store.saveRoom(room);
  changed.clear();
}
setInterval(saveRooms, 1000).unref(); // for the case of a crash

for (const signal of ['SIGINT', 'SIGTERM']) {
  process.on(signal, () => {
    saveRooms();
    process.exit(0);
  });
}

/** Goes on where the last process has stopped. */
function restore() {
  for (const { code, data } of store.rooms()) {
    try {
      const room = Room.restore(data());
      if (room.code !== code) throw new Error('wrong code');
      room.view([...room.players.values()][0]); // fails now rather than in front of the players
      rooms.set(code, room);
      streams.set(code, new Map());
    } catch (error) {
      console.error(`room ${code} can't be restored:`, error.message);
      store.removeRoom(code);
    }
  }
  for (const { id, code, data } of store.images()) {
    if (rooms.get(code)?.imagesInUse().has(id)) keepImage(id, { type: 'image/png', data: data(), code }, true);
    else store.removeImage(id, code);
  }
  for (const room of rooms.values()) {
    room.openJobs().forEach((job) => {
      job.images = job.images.filter((id) => images.has(id));
      paintJob(room, job);
    });
    runCritic(room);
  }
  if (rooms.size) console.log(`${rooms.size} rooms restored`);
}
restore();

server.listen(PORT, HOST, () => console.log(`http://${HOST}:${server.address().port}`));
