// Turns a prompt into a (bad) picture.
//
// PAINTER=sd    any server with the AUTOMATIC1111 API (/sdapi/v1/txt2img) at SD_URL,
//               by default the sd-server of stable-diffusion.cpp, see scripts/image-server.sh
// PAINTER=mock  random scribbles, to work on the game without a model

const PAINTER = process.env.PAINTER ?? 'sd';
const SD_URL = process.env.SD_URL ?? 'http://127.0.0.1:7861';
const TIMEOUT = 180_000;

// SD-Turbo was made for 512 pixels and falls apart below: at 192 things are recognizable but wrong,
// at 128 hardly, and at 64 the picture has nothing to do with the prompt any more.
export const LEVELS = {
  ok: { size: 256, steps: 1 },
  shitty: { size: 192, steps: 1 },
  worst: { size: 128, steps: 1 },
};

const SAMPLERS = ['euler', 'euler_a', 'heun', 'dpm2', 'dpm++2s_a', 'dpm++2m', 'dpm++2mv2', 'ipndm', 'ipndm_v', 'lcm',
  'ddim_trailing', 'tcd', 'res_multistep', 'res_2s', 'er_sde', 'euler_cfg_pp', 'euler_a_cfg_pp', 'euler_ge'];
const SCHEDULERS = ['discrete', 'karras', 'exponential', 'ays', 'gits', 'sgm_uniform', 'simple', 'smoothstep',
  'kl_optimal', 'lcm', 'bong_tangent'];

const number = (min, max, whole) => (v) => typeof v === 'number' && v >= min && v <= max && (!whole || Number.isInteger(v));
const text = (v) => typeof v === 'string' && v.length <= 300;
// 768 pixels need more than the 4 GB of the RTX 3050 Ti.
const OPTIONS = {
  size: (v) => number(64, 640, true)(v) && v % 64 === 0,
  steps: number(1, 30, true),
  cfg: number(0, 20),
  sampler: (v) => SAMPLERS.includes(v),
  scheduler: (v) => SCHEDULERS.includes(v),
  clipSkip: number(1, 12, true),
  eta: number(0, 5),
  seed: number(0, 2 ** 31, true),
  prefix: text,
  suffix: text,
  negative: text,
};

/** The name of the first invalid option, or null. All of them are optional. */
export function invalidOption(options) {
  if (!options || typeof options !== 'object' || Array.isArray(options)) return 'options';
  return Object.keys(options).find((key) => !Object.hasOwn(OPTIONS, key) || !OPTIONS[key](options[key])) ?? null;
}

let queue = Promise.resolve();

/** One picture at a time, since they all share one GPU. Resolves to { type, data }. */
export function paint(prompt, options) {
  const result = queue.then(() => (PAINTER === 'mock' ? scribble() : stableDiffusion(prompt, options)));
  queue = result.catch(() => {});
  return result;
}

/** The request for the image server. */
export function buildRequest(prompt, { size = 512, steps = 1, cfg = 1, sampler, scheduler, clipSkip, eta, seed = -1, prefix, suffix, negative }) {
  // Tags in angle brackets are commands for sd-server, players must not get to use them.
  const plain = [prefix, prompt, suffix].filter(Boolean).join(', ').replace(/[<>]/g, ' ');
  const extra = eta === undefined ? '' : `<sd_cpp_extra_args>${JSON.stringify({ sample_params: { eta } })}</sd_cpp_extra_args>`;
  return {
    prompt: plain + extra,
    negative_prompt: (negative ?? '').replace(/[<>]/g, ' '),
    width: size,
    height: size,
    steps,
    cfg_scale: cfg,
    seed,
    ...(sampler && { sampler_name: sampler }),
    ...(scheduler && { scheduler }),
    ...(clipSkip && { clip_skip: clipSkip }),
  };
}

async function stableDiffusion(prompt, options) {
  const res = await fetch(`${SD_URL}/sdapi/v1/txt2img`, {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify(buildRequest(prompt, options)),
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
