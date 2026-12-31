import { createServer } from 'node:http';
import { readFile } from 'node:fs/promises';
import { randomBytes, randomInt } from 'node:crypto';
import { GameError, Room } from './game.js';
import { LEVELS, invalidOption, paint } from './painter.js';

const HOST = process.env.HOST ?? '127.0.0.1';
const PORT = Number(process.env.PORT ?? 8765);
const ROOM_LIFETIME = 12 * 60 * 60 * 1000;
const MAX_ROOMS = 500;
const CRITIC_DELAY = Number(process.env.CRITIC_DELAY ?? 2200);

const FILES = {
  '/': ['index.html', 'text/html; charset=utf-8'],
  '/app.js': ['app.js', 'text/javascript; charset=utf-8'],
  '/style.css': ['style.css', 'text/css; charset=utf-8'],
  '/sounds.js': ['sounds.js', 'text/javascript; charset=utf-8'],
  '/lab.js': ['lab.js', 'text/javascript; charset=utf-8'],
  '/vendor/qrcode.mjs': ['vendor/qrcode.mjs', 'text/javascript; charset=utf-8'],
  '/icon.svg': ['icon.svg', 'image/svg+xml'],
};

const rooms = new Map(); // code -> Room
const streams = new Map(); // code -> Map(response -> player)
const images = new Map(); // id -> { type, data, code }

function newRoom() {
  if (rooms.size >= MAX_ROOMS) throw new GameError('Gerade sind zu viele Räume offen.');
  const letters = 'ABCDEFGHJKLMNPQRSTUVWXYZ';
  let code;
  do code = Array.from({ length: 4 }, () => letters[randomInt(letters.length)]).join('');
  while (rooms.has(code));
  const room = new Room(code);
  rooms.set(code, room);
  streams.set(code, new Map());
  return room;
}

function broadcast(room) {
  for (const [res, player] of streams.get(room.code) ?? []) send(res, 'state', room.view(player));
}

const send = (res, event, data) => res.write(`event: ${event}\ndata: ${JSON.stringify(data)}\n\n`);

function dropImages(room) {
  for (const [id, image] of images) if (image.code === room.code) images.delete(id);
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

/** Tells all windows to close and forgets the room. */
function closeRoom(room) {
  const listeners = [...streams.get(room.code).keys()];
  room.toRest();
  dropImages(room);
  rooms.delete(room.code);
  streams.delete(room.code);
  for (const res of listeners) {
    send(res, 'quit', null);
    res.end();
  }
}

async function paintJob(room, job) {
  const options = job.options ?? LEVELS[job.quality];
  const ids = job.images;
  for (let i = 0; i < job.count; i++) {
    if (room.game?.job !== job) break; // the game was stopped
    try {
      // A fixed seed from the lab would paint the same picture again.
      const picture = await paint(job.prompt, options.seed === undefined ? options : { ...options, seed: options.seed + i });
      const id = randomBytes(16).toString('base64url');
      images.set(id, { ...picture, code: room.code });
      ids.push(id);
    } catch (error) {
      console.error('painting failed:', error.message, error.cause?.code ?? '');
      break; // go on with those that worked
    }
    if (ids.length < job.count) broadcast(room);
  }
  if (ids.length) {
    if (!room.painted(job, ids)) return ids.forEach((id) => images.delete(id));
  } else {
    if (!room.paintFailed(job)) return;
    for (const [res, player] of streams.get(room.code) ?? []) {
      if (player.master && room.teamOf(player) === room.game.turn) send(res, 'problem', 'Die Bild-KI antwortet nicht. Versuch es gleich noch einmal.');
    }
  }
  broadcast(room);
}

const ACTIONS = {
  ping: () => {}, // is the room still there?
  sit: (room, player, { team, master }) => room.sit(player, team, master),
  set: (room, player, { key, value }) => room.set(key, value),
  start: (room) => {
    room.start();
    dropImages(room);
  },
  lobby: (room, player) => room.toLobby(player),
  prompt: (room, player, { prompt, number }) => void paintJob(room, room.prompt(player, prompt, number)),
  reroll: (room, player) => room.reroll(player),
  show: (room, player, { picture }) => room.show(player, picture),
  mark: (room, player, { card }) => room.mark(player, card),
  reveal: (room, player, { card }) => room.reveal(player, card),
  pass: (room, player) => room.pass(player),
  quit: (room, player) => {
    if (!room.local || !player.master) throw new GameError('Das geht nur beim Spielen an einem Rechner.');
    closeRoom(room);
  },
  lab: (room, player, { options }) => {
    if (options !== null) checkLab(room, options);
    room.lab = options;
  },
};

/** Debug rooms may paint without playing, with any options. */
async function paintLab(room, { prompt, options }) {
  checkLab(room, options);
  if (typeof prompt !== 'string' || !prompt.trim() || prompt.length > 300) throw new GameError('Schreib erst einen Prompt.');
  const start = Date.now();
  try {
    const { type, data } = await paint(prompt, options);
    return { image: `data:${type};base64,${data.toString('base64')}`, ms: Date.now() - start };
  } catch (error) {
    console.error('lab painting failed:', error.message);
    throw new GameError(`Malen ging nicht: ${error.message}`);
  }
}

function checkLab(room, options) {
  if (!room.debug) throw new GameError('Das geht nur im Debug-Modus.');
  const invalid = invalidOption(options);
  if (invalid) throw new GameError(`Ungültiger Wert für ${invalid}.`);
}

async function readJson(req) {
  let body = '';
  for await (const chunk of req.setEncoding('utf8')) {
    body += chunk;
    if (body.length > 10_000) throw new GameError('Zu viele Daten.');
  }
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

function listen(req, res, room, player) {
  res.writeHead(200, { 'content-type': 'text/event-stream', 'cache-control': 'no-cache', 'x-accel-buffering': 'no' });
  const listeners = streams.get(room.code);
  listeners.set(res, player);
  player.online++;
  broadcast(room);
  res.on('close', () => {
    listeners.delete(res);
    player.online--;
    broadcast(room);
  });
}

async function handle(req, res) {
  const url = new URL(req.url, 'http://localhost');
  const path = url.pathname;

  if (req.method === 'GET' && Object.hasOwn(FILES, path)) {
    const [file, type] = FILES[path];
    return reply(res, 200, await readFile(new URL(`public/${file}`, import.meta.url)), type);
  }
  if (req.method === 'GET' && path.startsWith('/img/')) {
    const image = images.get(path.slice(5));
    if (!image) return reply(res, 404, { error: 'Das Bild gibt es nicht mehr.' });
    res.writeHead(200, { 'content-type': image.type, 'cache-control': 'private, max-age=86400, immutable' });
    return res.end(image.data);
  }
  if (req.method === 'POST' && path === '/api/rooms') {
    const { name, local } = await readJson(req);
    if (local === true) {
      const room = newRoom();
      return reply(res, 200, { code: room.code, ...room.makeLocal() });
    }
    const probe = new Room('');
    probe.join(name); // don't open a room for an invalid name
    const room = newRoom();
    return reply(res, 200, { code: room.code, token: room.join(name) });
  }

  const match = path.match(/^\/api\/rooms\/([A-Z]{4})\/(join|events|act|lab)$/);
  if (!match) return reply(res, 404, { error: 'Nicht gefunden.' });
  const room = rooms.get(match[1]);
  if (!room) return reply(res, 404, { error: 'Diesen Raum gibt es nicht (mehr).' });
  room.touched = Date.now();

  if (match[2] === 'join' && req.method === 'POST') {
    const { name, puppet } = await readJson(req);
    const token = room.join(name, puppet === true);
    broadcast(room);
    return reply(res, 200, { code: room.code, token });
  }
  if (match[2] === 'events' && req.method === 'GET') {
    const player = room.players.get(url.searchParams.get('token'));
    if (!player) return reply(res, 403, { error: 'Du bist nicht in diesem Raum.' });
    return listen(req, res, room, player);
  }
  if (match[2] === 'lab' && req.method === 'POST') {
    const { token, ...args } = await readJson(req);
    if (!room.players.has(token)) return reply(res, 403, { error: 'Du bist nicht in diesem Raum.' });
    return reply(res, 200, await paintLab(room, args));
  }
  if (match[2] === 'act' && req.method === 'POST') {
    const { token, type, ...args } = await readJson(req);
    const player = room.players.get(token);
    if (!player) return reply(res, 403, { error: 'Du bist nicht in diesem Raum.' });
    if (!Object.hasOwn(ACTIONS, type)) throw new GameError('Das geht nicht.');
    ACTIONS[type](room, player, args);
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
    if (!res.headersSent) reply(res, expected ? 400 : 500, { error: expected ? error.message : 'Da ist etwas kaputtgegangen.' });
    else res.end();
  });
});

setInterval(() => {
  for (const listeners of streams.values()) for (const res of listeners.keys()) res.write(': ping\n\n');
}, 25_000).unref();

setInterval(() => {
  for (const [code, room] of rooms) {
    if (streams.get(code).size || Date.now() - room.touched < ROOM_LIFETIME) continue;
    dropImages(room);
    rooms.delete(code);
    streams.delete(code);
  }
}, 60_000).unref();

server.listen(PORT, HOST, () => console.log(`http://${HOST}:${server.address().port}`));
