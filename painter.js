// Turns a prompt into a (bad) picture.
//
// PAINTER=sd    any server with the AUTOMATIC1111 API (/sdapi/v1/txt2img) at SD_URL,
//               by default the sd-server of stable-diffusion.cpp, see scripts/image-server.sh
// PAINTER=mock  random scribbles, to work on the game without a model

const PAINTER = process.env.PAINTER ?? 'sd';
const SD_URL = process.env.SD_URL ?? 'http://127.0.0.1:7861';
const TIMEOUT = 180_000;

// SD-Turbo was made for 512 pixels, 1 to 4 steps and a cfg of 1. The further away, the worse.
export const LEVELS = {
  good: { size: 512, steps: 4, cfg: 1 },
  bad: { size: 448, steps: 2, cfg: 1 },
  worst: { size: 384, steps: 1, cfg: 2 },
};

let queue = Promise.resolve();

/** One picture at a time, since they all share one GPU. Resolves to { type, data }. */
export function paint(prompt, level) {
  const result = queue.then(() => (PAINTER === 'mock' ? scribble() : stableDiffusion(prompt, level)));
  queue = result.catch(() => {});
  return result;
}

/** The request for the image server. */
export function buildRequest(prompt, { size, steps, cfg }) {
  return {
    prompt: prompt.replace(/[<>]/g, ' '), // tags are commands for sd-server, players must not get to use them
    width: size,
    height: size,
    steps,
    cfg_scale: cfg,
    seed: -1,
  };
}

async function stableDiffusion(prompt, level) {
  const res = await fetch(`${SD_URL}/sdapi/v1/txt2img`, {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify(buildRequest(prompt, level)),
    signal: AbortSignal.timeout(TIMEOUT),
  });
  if (!res.ok) throw new Error(`image server: HTTP ${res.status} ${(await res.text()).slice(0, 200)}`);
  const { images } = await res.json();
  return { type: 'image/png', data: stripPng(Buffer.from(images[0], 'base64')) };
}

const KEEP = new Set(['IHDR', 'PLTE', 'tRNS', 'IDAT', 'IEND']);

/** Image servers write the prompt into the PNG's metadata, where curious players would find it. */
export function stripPng(png) {
  if (png.length < 8 || png.readUInt32BE(0) !== 0x89504e47) throw new Error('image server: not a PNG');
  const parts = [png.subarray(0, 8)];
  for (let pos = 8; pos + 12 <= png.length; ) {
    const end = pos + 12 + png.readUInt32BE(pos);
    if (KEEP.has(png.toString('latin1', pos + 4, pos + 8))) parts.push(png.subarray(pos, end));
    pos = end;
  }
  return Buffer.concat(parts);
}

async function scribble() {
  await new Promise((resolve) => setTimeout(resolve, 1500));
  const r = (n) => Math.floor(Math.random() * n);
  const color = () => `hsl(${r(360)} ${40 + r(50)}% ${30 + r(40)}%)`;
  const shapes = Array.from({ length: 9 }, () => {
    const points = Array.from({ length: 4 }, () => `${r(256)} ${r(256)}`);
    return `<path d="M${points[0]}C${points.slice(1).join(' ')}" stroke="${color()}" stroke-width="${4 + r(30)}" fill="${r(2) ? color() : 'none'}" stroke-linecap="round"/>`;
  });
  const svg = `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 256 256" width="256" height="256"><rect width="256" height="256" fill="${color()}"/>${shapes.join('')}</svg>`;
  return { type: 'image/svg+xml', data: Buffer.from(svg) };
}
