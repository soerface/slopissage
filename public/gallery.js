// The pictures that got a heart from this browser, kept in its own database (IndexedDB) for as long as
// it likes. The server never hears of it: it forgets all pictures soon after the game.
import { currentLanguage, t } from './i18n.js';
import { zip } from './zip.js';

const esc = (s) => String(s).replace(/[&<>"']/g, (c) => `&#${c.charCodeAt(0)};`);

// --- the database ---

let database;

function db() {
  database ??= new Promise((resolve, reject) => {
    const request = indexedDB.open('slopissage', 1);
    request.onupgradeneeded = () => request.result.createObjectStore('pictures', { keyPath: 'id' });
    request.onsuccess = () => resolve(request.result);
    request.onerror = () => reject(request.error);
  });
  return database;
}

async function run(mode, work) {
  const store = (await db()).transaction('pictures', mode).objectStore('pictures');
  const request = work(store);
  return new Promise((resolve, reject) => {
    request.onsuccess = () => resolve(request.result);
    request.onerror = () => reject(request.error);
  });
}

// One after the other, as each step depends on what is stored already.
let queue = Promise.resolve();
function later(work) {
  const result = queue.then(work);
  queue = result.catch((error) => console.warn('gallery:', error)); // e.g. in a private window
  return queue;
}

let count = 0;
let changed = () => {};
export const galleryCount = () => count;

/** `callback` is called whenever the number of pictures has changed. */
export function watchGallery(callback) {
  changed = callback;
  later(recount);
}

async function recount() {
  const before = count;
  count = await run('readonly', (store) => store.count());
  if (count !== before) changed();
}

const stored = new Map(); // id -> what was stored last, to skip everything that is not new
const dismissed = new Set(); // deleted in the gallery, although the heart is still there

/** Keeps what has a heart from this player, and adds what is known about it later: the prompt, at the end. */
export function keepFavorites({ game, players }) {
  for (const { image, mine, prompt, team, by } of game?.saved ?? []) {
    if (!mine || dismissed.has(image)) continue;
    const clue = game.history.find((c) => c.image === image);
    const entry = {
      id: image,
      team,
      prompt,
      fans: by,
      words: clue?.guesses ?? null, // null if it was never shown
      number: clue?.number ?? null,
      players: players.map((p) => p.name).filter(Boolean),
    };
    const text = JSON.stringify(entry);
    if (stored.get(image) === text) continue;
    stored.set(image, text);
    later(async () => {
      const before = await run('readonly', (store) => store.get(image));
      let blob = before?.blob;
      if (!blob) {
        const res = await fetch(`/img/${image}`);
        if (!res.ok) return;
        blob = await res.blob();
      }
      await run('readwrite', (store) => store.put({ ...entry, prompt: prompt ?? before?.prompt ?? null, blob, date: before?.date ?? Date.now() }));
      await recount();
    });
  }
}

/** After the heart was taken back. */
export function forget(id) {
  stored.delete(id);
  dismissed.delete(id);
  return remove(id);
}

function remove(id) {
  return later(async () => {
    await run('readwrite', (store) => store.delete(id));
    await recount();
  });
}

// --- showing it ---

/** A file is named after the prompt. */
export function fileName(prompt) {
  const name = (prompt ?? '').toLowerCase().replace(/[^\p{L}\p{N}]+/gu, '-').slice(0, 60).replace(/^-|-$/g, '');
  return `slopissage-${name || 'bild'}.png`;
}

export const DOWNLOAD_ICON = '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M12 3.5v11.5M7 10.5l5 5 5-5M4.5 20.5h15"/></svg>';
const DELETE_ICON = '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M4 6.5h16M9.5 6.5v-3h5v3M6.5 6.5l1 14h9l1-14"/></svg>';

const dialog = () => document.querySelector('#gallery');
let urls = []; // of the pictures that are shown

/** An evening lasts until 5 in the morning. */
const evening = (date, language = currentLanguage(), style = { weekday: 'long', day: 'numeric', month: 'long', year: 'numeric' }) =>
  new Date(date - 5 * 60 * 60 * 1000).toLocaleDateString(language, style);

function figure(picture) {
  const url = URL.createObjectURL(picture.blob);
  urls.push(url);
  const words = (picture.words ?? []).map((w) => `<span class="chip ${w.kind}">${esc(w.word)}</span>`).join('');
  return `<figure class="${picture.team}">
    <div class="pic"><button class="art" data-do="zoom" aria-label="${t('Bild vergrößern')}"><img src="${url}" alt="${esc(picture.prompt ?? '')}"></button>
      <button class="heart" data-do="discard" data-id="${picture.id}" aria-label="${t('Aus der Galerie löschen')}" title="${t('Aus der Galerie löschen')}">${DELETE_ICON}</button>
      <a class="download" href="${url}" download="${fileName(picture.prompt)}" aria-label="${t('Bild herunterladen')}" title="${t('Bild herunterladen')}">${DOWNLOAD_ICON}</a></div>
    <figcaption>${picture.prompt ? `<q>${esc(picture.prompt)}</q>` : `<span>${t('Der Prompt wurde nicht verraten.')}</span>`}
      ${picture.words ? words : `<b>${t('Nie gezeigt')}</b>`}</figcaption></figure>`;
}

const all = async () => (await run('readonly', (store) => store.getAll())).sort((a, b) => b.date - a.date);

async function fill() {
  let pictures = [];
  let problem = null;
  await queue;
  try {
    pictures = await all();
  } catch {
    problem = t('Dieser Browser lässt hier nichts speichern, zum Beispiel in einem privaten Fenster.');
  }
  urls.forEach((url) => URL.revokeObjectURL(url));
  urls = [];
  const evenings = Map.groupBy ? Map.groupBy(pictures, (p) => evening(p.date)) : group(pictures);
  const sections = [...evenings].map(([title, list]) => {
    const people = [...new Set(list.flatMap((p) => p.players))];
    return `<section><h3>${esc(title)}</h3>${people.length ? `<p class="hint">${t('Mit {names}', { names: esc(people.join(', ')) })}</p>` : ''}
      <div class="gallery">${list.map(figure).join('')}</div></section>`;
  });
  dialog().innerHTML = `<div class="plaque">
    <div class="bar"><h2>${t('Deine Galerie')}</h2><button data-do="close">${t('Schließen')}</button></div>
    <p class="hint">${problem ?? (pictures.length
      ? t('Diese Bilder liegen nur in diesem Browser. Löschst du seine Daten, sind sie weg, also sichere die schönsten.')
      : t('Noch leer. Gib beim Spielen einem Bild ein Herz, dann landet es hier. Gespeichert wird nur in diesem Browser.'))}</p>
    ${pictures.length > 1 ? `<button data-do="zip">${t('Alle {n} Bilder herunterladen', { n: pictures.length })}</button>` : ''}
    ${sections.join('')}</div>`;
}

function group(pictures) {
  const groups = new Map();
  for (const p of pictures) groups.set(evening(p.date), [...(groups.get(evening(p.date)) ?? []), p]);
  return groups;
}

export async function openGallery() {
  await fill();
  dialog().showModal();
  dialog().scrollTop = 0;
  // Asks the browser not to clean it up when space gets scarce.
  if (count) navigator.storage?.persist?.().catch(() => {});
}

/** The first click only asks. */
export async function discard(id, button) {
  if (!button.classList.contains('sure')) {
    button.classList.add('sure');
    button.innerHTML = t('Löschen?');
    return;
  }
  dismissed.add(id);
  await remove(id);
  const { scrollTop } = dialog();
  await fill();
  dialog().scrollTop = scrollTop;
}

/** Everything as one file, with the prompts in a text file. */
export async function downloadGallery() {
  const pictures = await all();
  const used = new Map();
  const files = [];
  const lines = [];
  for (const picture of pictures.reverse()) {
    const date = evening(picture.date, 'sv', {}); // Swedish dates are 2027-01-31
    const base = `${date}-${fileName(picture.prompt).replace(/^slopissage-/, '').replace(/\.png$/, '')}`;
    const n = (used.get(base) ?? 0) + 1;
    used.set(base, n);
    const name = `${base}${n > 1 ? `-${n}` : ''}.png`;
    files.push({ name, data: new Uint8Array(await picture.blob.arrayBuffer()) });
    lines.push(`${name}\n  ${picture.prompt ?? '?'}\n  ${(picture.words ?? []).map((w) => w.word).join(', ')}\n`);
  }
  files.push({ name: 'prompts.txt', data: new TextEncoder().encode(lines.join('\n')) });
  const url = URL.createObjectURL(new Blob([zip(files)], { type: 'application/zip' }));
  const link = Object.assign(document.createElement('a'), { href: url, download: 'slopissage-galerie.zip' });
  link.click();
  setTimeout(() => URL.revokeObjectURL(url), 60_000);
}
