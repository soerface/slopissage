// Asks the game for work, has the image server paint it, and sends the picture back.
//
// GAME_URL       where the game is, default http://127.0.0.1:8765
// PAINTER_TOKEN  or TOKEN_FILE, see token.js
// SD_URL         any server with the AUTOMATIC1111 API (/sdapi/v1/txt2img), by default the sd-server
//                of stable-diffusion.cpp on http://127.0.0.1:7861
// PAINTER=mock   colourful noise, to work on the game without a model
// ONLY_ON_AC=1   take a break while a laptop runs on battery
import { readFileSync, readdirSync } from 'node:fs';
import { setTimeout as sleep } from 'node:timers/promises';
import { fileURLToPath } from 'node:url';
import { crc32, deflateSync } from 'node:zlib';
import { painterToken } from '../token.js';

const GAME_URL = (process.env.GAME_URL ?? 'http://127.0.0.1:8765').replace(/\/+$/, '');
const SD_URL = process.env.SD_URL ?? 'http://127.0.0.1:7861';
const MOCK = process.env.PAINTER === 'mock';

// SD-Turbo was made for 512 pixels, 1 to 4 steps and a cfg of 1. The further away, the worse.
export const LEVELS = {
  good: { size: 512, steps: 4, cfg: 1 },
  bad: { size: 448, steps: 2, cfg: 1 },
  worst: { size: 384, steps: 1, cfg: 2 },
};

/** The request for the image server. The game only decides on the prompt and one of the levels. */
export function buildRequest({ prompt, quality }) {
  if (typeof prompt !== 'string' || !Object.hasOwn(LEVELS, quality)) throw new Error('strange job');
  const { size, steps, cfg } = LEVELS[quality];
  return {
    prompt: prompt.slice(0, 300).replace(/[<>]/g, ' '), // tags are commands for sd-server, players must not get to use them
    width: size,
    height: size,
    steps,
    cfg_scale: cfg,
    seed: -1,
  };
}

async function stableDiffusion(job) {
  const res = await fetch(`${SD_URL}/sdapi/v1/txt2img`, {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify(buildRequest(job)),
    signal: AbortSignal.timeout(110_000),
  });
  if (!res.ok) throw new Error(`image server: HTTP ${res.status} ${(await res.text()).slice(0, 200)}`);
  return Buffer.from((await res.json()).images[0], 'base64');
}

/** A PNG of random waves. */
export function noise(size = 128) {
  const [a, b, c, d] = Array.from({ length: 4 }, () => 0.02 + Math.random() * 0.12);
  const rows = Buffer.alloc((size * 3 + 1) * size);
  for (let y = 0; y < size; y++) {
    for (let x = 0; x < size; x++) {
      const at = y * (size * 3 + 1) + 1 + x * 3;
      rows[at] = 128 + 127 * Math.sin(x * a + y * b);
      rows[at + 1] = 128 + 127 * Math.sin(x * c - y * a);
      rows[at + 2] = 128 + 127 * Math.sin(x * b * Math.cos(y * d));
    }
  }
  const chunk = (type, data) => {
    const body = Buffer.concat([Buffer.from(type), data]);
    const [length, crc] = [Buffer.alloc(4), Buffer.alloc(4)];
    length.writeUInt32BE(data.length);
    crc.writeUInt32BE(crc32(body));
    return Buffer.concat([length, body, crc]);
  };
  const header = Buffer.alloc(13);
  header.writeUInt32BE(size, 0);
  header.writeUInt32BE(size, 4);
  header.set([8, 2], 8); // 8 bits, RGB
  return Buffer.concat([
    Buffer.from('89504e470d0a1a0a', 'hex'), chunk('IHDR', header), chunk('IDAT', deflateSync(rows)), chunk('IEND', Buffer.alloc(0)),
  ]);
}

function onBattery() {
  const root = '/sys/class/power_supply/';
  try {
    const mains = readdirSync(root).filter((name) => readFileSync(`${root}${name}/type`, 'utf8').trim() === 'Mains');
    return mains.length > 0 && mains.every((name) => readFileSync(`${root}${name}/online`, 'utf8').trim() === '0');
  } catch {
    return false;
  }
}

/** Why no work should be taken now, or null. */
async function obstacle() {
  if (process.env.ONLY_ON_AC === '1' && onBattery()) return 'on battery';
  if (MOCK) return null;
  try {
    await fetch(SD_URL, { signal: AbortSignal.timeout(5000) });
    return null;
  } catch {
    return 'waiting for the image server (at the first start until the model is downloaded)';
  }
}

async function main() {
  const ask = async (path, options = {}) => {
    const headers = { ...options.headers, authorization: `Bearer ${painterToken()}` };
    const res = await fetch(`${GAME_URL}/api/painter/${path}`, { signal: AbortSignal.timeout(60_000), ...options, headers });
    if (!res.ok) throw new Error(`game: HTTP ${res.status}`);
    return res.status === 204 ? null : res.json();
  };
  let last;
  const say = (text) => {
    if (text !== last) console.log(text); // once, not on every try
    last = text;
  };

  for (;;) {
    const problem = await obstacle();
    if (problem) {
      say(problem);
      await sleep(5000);
      continue;
    }
    let job;
    try {
      job = await ask('next');
      say(`connected to ${GAME_URL}`);
    } catch (error) {
      say(`can't reach ${GAME_URL}: ${error.cause?.code ?? error.message}`);
      await sleep(5000);
      continue;
    }
    if (!job) continue;
    try {
      const png = MOCK ? (await sleep(1500), noise()) : await stableDiffusion(job);
      await ask(`jobs/${job.id}`, { method: 'POST', headers: { 'content-type': 'image/png' }, body: png });
    } catch (error) {
      console.error(error.message);
      last = null;
      await ask(`jobs/${job.id}`, { method: 'POST' }).catch(() => {});
      await sleep(1000);
    }
  }
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  for (const signal of ['SIGINT', 'SIGTERM']) process.on(signal, () => process.exit(0));
  main();
}
