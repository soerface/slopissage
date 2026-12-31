// The picture lab of the debug mode: tries out options of the image model, see painter.js.

const PRESETS = {
  Gut: { size: 512, steps: 4 },
  Mies: { size: 448, steps: 2 },
  Unterirdisch: { size: 384, cfg: 2 },
  'Sehr klein': { size: 128 },
  'MS Paint': { size: 384, suffix: 'terrible ms paint drawing' },
};
const BASE = { size: 256, steps: 1, cfg: 1 };
const SAMPLERS = ['euler', 'euler_a', 'heun', 'dpm2', 'dpm++2s_a', 'dpm++2m', 'dpm++2mv2', 'ipndm', 'ipndm_v', 'lcm',
  'ddim_trailing', 'tcd', 'res_multistep', 'res_2s', 'er_sde', 'euler_cfg_pp', 'euler_a_cfg_pp', 'euler_ge'];
const SCHEDULERS = ['discrete', 'karras', 'exponential', 'ays', 'gits', 'sgm_uniform', 'simple', 'smoothstep',
  'kl_optimal', 'lcm', 'bong_tangent'];
const TEXTS = ['prefix', 'suffix', 'negative', 'sampler', 'scheduler'];

const dialog = document.querySelector('#lab');
const esc = (s) => String(s).replace(/[&<>"']/g, (c) => `&#${c.charCodeAt(0)};`);
const range = (name, label, min, max, step) =>
  `<label><span>${label}: <output name="${name}Out"></output></span><input type="range" name="${name}" min="${min}" max="${max}" step="${step}"></label>`;
const select = (name, label, options) =>
  `<label>${label}<select name="${name}"><option value="">Automatisch</option>${options.map((o) => `<option>${o}</option>`).join('')}</select></label>`;

const HINT = 'Ein Klick auf ein Bild holt dessen Optionen zurück.';
const HTML = `<form>
  <div class="controls">
    <div class="pair"><h2>Bildlabor</h2><button type="button" data-lab="close">Schließen</button></div>
    <label>Prompt<textarea name="prompt" rows="2" maxlength="300">a grumpy cat riding a toaster through space</textarea></label>
    <button class="main">Malen</button>
    <div class="presets">${Object.keys(PRESETS).map((name) => `<button type="button" data-preset="${name}">${name}</button>`).join('')}</div>
    ${range('size', 'Größe in px (gemacht für 512, darüber sehr langsam)', 64, 640, 64)}
    ${range('steps', 'Schritte (gemacht für 1 bis 4)', 1, 30, 1)}
    ${range('cfg', 'CFG, Prompt-Treue (gemacht für 1)', 0, 20, 0.5)}
    <label>Stil davor<input name="prefix" maxlength="300" placeholder="z. B. crayon drawing"></label>
    <label>Stil danach<input name="suffix" maxlength="300" placeholder="z. B. terrible ms paint drawing"></label>
    <label>Negativ-Prompt (wirkt nur bei CFG ungleich 1)<input name="negative" maxlength="300" placeholder="z. B. beautiful, detailed"></label>
    <div class="pair">${select('sampler', 'Sampler', SAMPLERS)}${select('scheduler', 'Scheduler', SCHEDULERS)}</div>
    <div class="pair">
      <label>CLIP-Skip (1–12)<input type="number" name="clipSkip" min="1" max="12" placeholder="auto"></label>
      <label>Eta, Rauschen (0–5)<input type="number" name="eta" min="0" max="5" step="0.1" placeholder="auto"></label>
    </div>
    <label>Seed (leer: jedes Mal ein anderes Bild)<input type="number" name="seed" min="0" max="2147483648" placeholder="zufällig"></label>
    <label class="line"><input type="checkbox" name="ingame" checked> Auch im Debug-Spiel verwenden</label>
    <button type="button" data-lab="copy">Optionen als Text kopieren</button>
    <p class="hint">${HINT}</p>
  </div>
  <div class="results"></div>
</form>`;

let post;
let copy;

const form = () => dialog.querySelector('form');

/** Only what differs from the model's defaults, besides size, steps and cfg. */
function read() {
  const f = form().elements;
  const options = {};
  for (const name of ['size', 'steps', 'cfg', 'clipSkip', 'eta', 'seed']) if (f[name].value !== '') options[name] = Number(f[name].value);
  for (const name of TEXTS) if (f[name].value.trim()) options[name] = f[name].value.trim();
  return options;
}

function write(options) {
  const f = form().elements;
  for (const name of ['size', 'steps', 'cfg', 'clipSkip', 'eta', 'seed', ...TEXTS]) f[name].value = options[name] ?? '';
  showValues();
}

function showValues() {
  const f = form().elements;
  for (const name of ['size', 'steps', 'cfg']) f[`${name}Out`].value = f[name].value;
}

// Not when the lab is merely opened, that would override the quality chosen in the settings.
let timer;
function changed() {
  showValues();
  clearTimeout(timer);
  timer = setTimeout(useInGame, 300);
}

const useInGame = () =>
  post('act', { type: 'lab', options: form().elements.ingame.checked ? read() : null }).catch((error) => say(error.message));

const describe = (options) => Object.entries(options).map(([key, value]) => `${key}: ${typeof value === 'string' ? JSON.stringify(value) : value}`).join(', ');

function say(text) {
  form().querySelector('.hint').textContent = text;
}

async function paint() {
  const button = form().querySelector('.main');
  const prompt = form().elements.prompt.value.trim();
  const options = read();
  button.disabled = true;
  button.textContent = 'Malt …';
  try {
    const { image, ms } = await post('lab', { prompt, options });
    say(HINT);
    const result = document.createElement('button');
    result.type = 'button';
    result.innerHTML = `<img src="${image}" alt=""><b>${(ms / 1000).toFixed(1)} s</b><span>${esc(describe(options))}</span><span>„${esc(prompt)}“</span>`;
    result.addEventListener('click', () => {
      form().elements.prompt.value = prompt;
      write(options);
      changed();
    });
    form().querySelector('.results').prepend(result);
  } catch (error) {
    say(error.message);
  } finally {
    button.disabled = false;
    button.textContent = 'Malen';
  }
}

export function openLab(postToRoom, copyText) {
  post = postToRoom;
  copy = copyText;
  if (!form()) {
    dialog.innerHTML = HTML;
    write({ ...BASE, ...PRESETS.Mies });
    form().addEventListener('input', changed);
    form().addEventListener('submit', (event) => {
      event.preventDefault();
      event.stopPropagation();
      if (!form().querySelector('.main').disabled) paint();
    });
    form().addEventListener('click', async (event) => {
      const { lab, preset } = event.target.dataset;
      if (preset) {
        write({ ...BASE, ...PRESETS[preset] });
        changed();
      }
      if (lab === 'close') dialog.close();
      if (lab === 'copy') event.target.textContent = (await copy(describe(read()))) ? `Kopiert: ${describe(read())}` : 'Kopieren ging nicht';
    });
  }
  dialog.showModal();
}
