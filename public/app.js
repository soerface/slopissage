import { DOWNLOAD_ICON, discard, downloadGallery, fileName, forget, galleryCount, keepFavorites, openGallery, watchGallery } from './gallery.js';
import { LANGUAGES, chooseLanguage, currentLanguage, loadLanguage, t } from './i18n.js';
import { muted, play, soundsFor, toggleSound, unlock } from './sounds.js';
import qrcode from './vendor/qrcode.mjs';

const $ = (selector) => document.querySelector(selector);
const esc = (s) => String(s).replace(/[&<>"']/g, (c) => `&#${c.charCodeAt(0)};`);
const TEAM = { red: 'Rot', blue: 'Blau' };
const NUMBERS = [1, 2, 3, 4, 5, 6, 7, 8, 9];

// How to speak of the team that has the turn. Against the critic there is only one.
const turnTitle = () => (state.duo ? t('Ihr seid dran') : t('Team {team} ist dran', { team: t(TEAM[state.game.turn]) }));
const guessTitle = () => (state.duo ? t('Jetzt wird geraten') : t('Team {team} rät', { team: t(TEAM[state.game.turn]) }));
const clueTitle = (c) => (state.duo ? wordCount(c.number) : `${t(TEAM[c.team])}, ${wordCount(c.number)}`);

function outcome() {
  const { winner, reason, left } = state.game;
  if (!state.duo) {
    const loser = t(TEAM[winner === 'red' ? 'blue' : 'red']);
    return [t('Team {team} gewinnt', { team: t(TEAM[winner]) }), reason === 'black' ? t('Team {team} hat die schwarze Karte erwischt.', { team: loser }) : t('Alle Wörter gefunden.')];
  }
  if (winner === 'red') return [t('Die Ausstellung ist gerettet'), t(left.blue === 1
    ? 'Alle Wörter gefunden, und {cards} der Kritikerin war noch verdeckt.'
    : 'Alle Wörter gefunden, und {cards} der Kritikerin waren noch verdeckt.', { cards: plural(left.blue, t('Karte'), t('Karten')) })];
  return [t('Die Ausstellung ist geplatzt'), reason === 'black' ? t('Ihr habt die schwarze Karte erwischt.') : t('Alle Karten der Kritikerin liegen offen.')];
}

/** The best result so far against a critic this strict. */
function record() {
  const { critic } = state.settings;
  const games = state.results.filter((g) => g.critic === critic);
  if (!games.length) return '';
  const best = Math.max(0, ...games.filter((g) => g.won).map((g) => g.left));
  const label = t(SETTINGS.critic[1].find(([value]) => value === critic)[1]);
  return `${label}: ${plural(games.length, t('Partie'), t('Partien'))}, ${best ? t('Rekord {cards}', { cards: plural(best, t('verdeckte Karte'), t('verdeckte Karten')) }) : t('noch kein Sieg')}.`;
}

const criticArt = () => `<svg class="critic" viewBox="0 0 200 200" role="img" aria-label="${t('Die Kritikerin')}">
  <rect width="200" height="200" fill="#c9dcf0"/><path d="M28 200c4-44 38-58 72-58s68 14 72 58z" fill="#17150f"/><path d="M80 128h40v26c-10 10-30 10-40 0z" fill="#e2b99a"/><path d="M76 142c14 12 34 12 48 0v16c-14 10-34 10-48 0z" fill="#17150f"/>
  <circle cx="100" cy="26" r="20" fill="#8d877b"/><path d="M50 92c-6-46 20-62 50-62s56 16 50 62c-6-20-20-32-50-32s-44 12-50 32z" fill="#8d877b"/><ellipse cx="100" cy="92" rx="44" ry="50" fill="#f0cdb0"/>
  <path d="M58 82c-4-34 18-44 42-44s46 10 42 44c-10-18-24-24-42-24s-32 6-42 24z" fill="#8d877b"/><path d="M66 74l26 8M134 70l-24 12" stroke="#2a241b" stroke-width="5" stroke-linecap="round"/>
  <path d="M70 92h20M112 92h18" stroke="#2a241b" stroke-width="4" stroke-linecap="round"/><circle cx="80" cy="95" r="4" fill="#2a241b"/><circle cx="121" cy="95" r="4" fill="#2a241b"/>
  <circle cx="121" cy="93" r="16" fill="#ffffff55" stroke="#d3a546" stroke-width="4"/><path d="M136 100c8 22 4 40-2 56" stroke="#d3a546" stroke-width="2.5" fill="none"/>
  <path d="M100 96l-6 16h9" stroke="#b98a6a" stroke-width="3" fill="none" stroke-linecap="round"/><path d="M84 128c10-9 24-9 32-1" stroke="#b93526" stroke-width="5" fill="none" stroke-linecap="round"/></svg>`;

function criticText() {
  const { words, pending } = state.game.critic;
  const shown = words.map((w) => `<span class="chip blue">${esc(w)}</span>`).join(' ');
  return `${words.length ? t('Sie deckt auf: {words}', { words: shown }) : ''} ${pending ? t('Noch {cards} …', { cards: plural(pending, t('Karte'), t('Karten')) }) : ''}`;
}

const plural = (n, one, many) => `${n} ${n === 1 ? one : many}`;

// ?p=2 gives a tab its own player, to try the game alone in several tabs.
const slot = new URLSearchParams(location.search).get('p') ?? '';
const lastRoom = `room-${slot}`;
const tokenKey = (code) => `token-${code}-${slot}`;
const roomInUrl = () => (/^#([A-Za-z]{4})$/.exec(location.hash)?.[1] ?? '').toUpperCase();

// Playing in front of a big screen: this window is the desk of the Slopkünstler ('kunst') or the big screen ('raten').
let side = null;

let state = null;
let session = null; // { code, token }
let stream = null;
// What a Slopkünstler is working on: the clue of their team, also while the other one has the turn.
let work = null; // { team, clue, step, active }
let workKey = ''; // the next three are for one clue only
let number = null;
let draft = null; // the prompt as far as it is typed
let chosen = null; // which of several pictures to show
let busy = false;

// --- talking to the server ---

async function post(path, body) {
  let res;
  try {
    res = await fetch(path, { method: 'POST', body: JSON.stringify(body) });
  } catch {
    throw new Error(t('Keine Verbindung zum Server.'));
  }
  const data = await res.json().catch(() => ({ error: t('Der Server antwortet nicht richtig.') }));
  if (!res.ok) throw Object.assign(new Error(t(data.error, data.params)), { status: res.status });
  return data;
}

async function act(type, args = {}) {
  if (busy) return;
  busy = true;
  try {
    await post(`/api/rooms/${session.code}/act`, { ...args, token: session.token, type });
  } catch (error) {
    toast(error.message);
  } finally {
    busy = false;
  }
}

/** Has the game been updated since this page was loaded? Then the next one goes on with the work. */
function outdatedPage() {
  const { version } = document.documentElement.dataset;
  if (state.version === version || sessionStorage.getItem('reloaded') === state.version) return false;
  sessionStorage.setItem('reloaded', state.version); // only once, should it not help
  sessionStorage.setItem('work', JSON.stringify({ workKey, number, draft: $('#prompt')?.value ?? draft, chosen }));
  return true;
}

function connect(code, token) {
  session = { code, token };
  stream?.close();
  stream = new EventSource(`/api/rooms/${code}/events?token=${encodeURIComponent(token)}`);
  stream.addEventListener('state', (event) => {
    document.body.classList.remove('offline');
    const before = state;
    state = JSON.parse(event.data);
    if (outdatedPage()) return location.reload();
    if (before?.phase !== state.phase) restartSlides();
    render(before);
    // On one computer both windows share the speakers, so only the Slopkünstler's plays.
    if (side !== 'raten') play(soundsFor(before, state));
    keepFavorites(state);
  });
  stream.addEventListener('quit', () => {
    localStorage.removeItem(`local-${code}`);
    if (localStorage.getItem(lastRoom)?.includes(code)) localStorage.removeItem(lastRoom);
    const screen = side === 'raten';
    leave();
    if (wantsOnline) {
      wantsOnline = false;
      $('#name').scrollIntoView({ block: 'center' });
      $('#name').focus();
    }
    if (screen) window.close(); // works, as the other window has opened it
  });
  stream.addEventListener('stopped', (event) => toast(t('{name} hat das Spiel abgebrochen.', { name: JSON.parse(event.data).name || t('Der Rechner') })));
  stream.addEventListener('problem', (event) => toast(t(JSON.parse(event.data))));
  stream.onerror = () => {
    document.body.classList.add('offline');
    // The browser retries by itself, unless the server refused or the page is being closed.
    if (stream.readyState === EventSource.CLOSED) setTimeout(reconnect, 2000, stream);
  };
}

async function reconnect(failed) {
  if (stream !== failed) return;
  const { code, token } = session;
  try {
    await post(`/api/rooms/${code}/act`, { token, type: 'ping' });
  } catch (error) {
    if (stream !== failed) return;
    if (error.status === 403 || error.status === 404) {
      localStorage.removeItem(side ? `local-${code}` : tokenKey(code));
      if (localStorage.getItem(lastRoom)?.includes(code)) localStorage.removeItem(lastRoom);
      leave();
      return toast(t('Diesen Raum gibt es nicht mehr.'));
    }
    return setTimeout(reconnect, 3000, failed);
  }
  if (stream === failed) connect(code, token);
}

function leave() {
  stream?.close();
  stream = state = session = side = null;
  document.body.classList.remove('offline');
  history.replaceState(null, '', location.pathname + location.search);
  render();
}

let visit = {}; // the room that somebody is about to enter: { code, running }

/** Finds out whether a game is running there, as watching needs no name. */
async function lookInto(code) {
  let res;
  try {
    res = await fetch(`/api/rooms/${code}/peek`);
  } catch {
    return; // whoever goes on will be told
  }
  const data = await res.json().catch(() => ({}));
  if (state || roomInUrl() !== code) return;
  if (!res.ok) {
    if (res.status === 404) leave();
    return toast(t(data.error ?? 'Der Server antwortet nicht richtig.'));
  }
  visit = { code, running: data.running };
  render();
}

/** From the home page to the one of a room. */
function goTo() {
  const code = $('#code').value.trim().toUpperCase();
  if (!/^[A-Z]{4}$/.test(code)) return toast(t('Der Raumcode hat vier Buchstaben.'));
  if ($('#name').value) localStorage.setItem(`name-${slot}`, $('#name').value);
  location.hash = code;
}

async function enter(path, body) {
  try {
    const joined = await post(path, { ...body, lang: currentLanguage() });
    if (body.name) localStorage.setItem(`name-${slot}`, body.name);
    localStorage.setItem(tokenKey(joined.code), joined.token);
    localStorage.setItem(lastRoom, joined.code);
    history.replaceState(null, '', `${location.pathname}${location.search}#${joined.code}`);
    connect(joined.code, joined.token);
  } catch (error) {
    toast(error.message);
  }
}

// --- playing in front of a big screen ---

const localHash = (code, which) => `local-${code}-${which}`;

const localTokens = (code) => JSON.parse(localStorage.getItem(`local-${code}`)) ?? {};

/** Makes this window the desk, in a new room or in one that exists already. */
async function startLocal(room) {
  if (room && localTokens(room).kunst) return (location.hash = localHash(room, 'kunst')); // it has been here before
  try {
    const { code, artists, guessers } = await post(...(room ? [`/api/rooms/${room}/join`, { desk: true }] : ['/api/rooms', { local: true, lang: currentLanguage() }]));
    localStorage.setItem(`local-${code}`, JSON.stringify({ kunst: artists, raten: guessers }));
    localStorage.setItem(lastRoom, localHash(code, 'kunst'));
    location.hash = localHash(code, 'kunst');
  } catch (error) {
    toast(error.message);
  }
}

/** A finger as the pointer, and a small screen. Tablets can be used with a second screen. */
const onPhone = () => matchMedia('(pointer: coarse) and (hover: none)').matches && Math.min(screen.width, screen.height) < 600;

/** A living room: the artists at the laptop with the colours, everyone else in front of the television. */
function sceneArt() {
  const KEY = 'rbnrbrnbkrnb';
  const cards = (x, y, w, h, gap, keyed) => [...KEY].map((kind, i) =>
    `<rect class="${keyed ? kind : 'paper'}" x="${x + (i % 4) * (w + gap)}" y="${y + Math.floor(i / 4) * (h + gap)}" width="${w}" height="${h}" rx="1.5"/>`).join('');
  const body = '<path d="M-17 34c0-15 7-22 17-22s17 7 17 22z"/>';
  const artist = (x, team) => `<g class="${team}" transform="translate(${x} 120)">${body}<circle class="skin" r="10.5"/><path class="hair" d="M-10.5-1a10.5 10.5 0 0 1 21 0c-5-5-16-5-21 0z"/></g>`;
  const guesser = (x, y, team) => `<g class="${team}" transform="translate(${x} ${y})">${body}<circle class="hair" r="10.5"/></g>`;
  return `<svg class="scene" viewBox="0 0 340 236" role="img" aria-label="${t('Alle schauen auf den Fernseher, die beiden Slopkünstler sitzen am Laptop')}">
    <rect class="wall" width="340" height="236" rx="4"/><rect class="dark" y="196" width="340" height="40"/>
    <rect class="gold" x="92" y="14" width="224" height="112" rx="3"/><rect class="dark" x="98" y="20" width="212" height="100"/>
    <rect class="paper frame-line" x="106" y="29" width="74" height="74"/><path class="squiggle" d="M126 76c4-20 20-24 26-10 3 9-9 13-12 6M122 78h34c6 0 8-6 7-12"/>
    ${cards(190, 30, 25, 20, 3.5, false)}
    ${artist(34, 'r')}${artist(74, 'b')}
    <rect class="k" x="14" y="152" width="82" height="50" rx="3"/><rect class="paper" x="19" y="157" width="72" height="40"/>${cards(23, 160, 14.5, 9.5, 2.5, true)}
    <rect class="wood" x="3" y="201" width="104" height="6" rx="3"/>
    ${guesser(168, 162, 'r')}${guesser(210, 158, 'b')}${guesser(252, 162, 'r')}${guesser(292, 159, 'b')}
    <rect class="wood" x="140" y="188" width="180" height="36" rx="9"/><rect class="arm" x="130" y="180" width="18" height="44" rx="8"/><rect class="arm" x="312" y="180" width="18" height="44" rx="8"/></svg>`;
}

function explainPhone() {
  $('#phone').innerHTML = `<div class="plaque">
    <h2>${t('Dafür braucht ihr einen Rechner')}</h2>
    ${sceneArt()}
    <dl>
      <dt class="tv">${t('Fernseher')}</dt><dd>${t('Alle sehen das Bild und raten.')}</dd>
      <dt>${t('Laptop')}</dt><dd>${state.duo ? t('Der Slopkünstler sieht die Farben und schreibt die Prompts.') : t('Die Slopkünstler sehen die Farben und schreiben die Prompts.')}</dd>
    </dl>
    <p>${t('Du bist anscheinend am Handy. Dort könnt ihr {online} spielen, auch wenn ihr zusammensitzt: Jeder nimmt das eigene Handy.', { online: `<b>${t('online')}</b>` })}</p>
    <button class="main" data-do="online">${t('Online spielen')}</button>
    <button data-do="close">${t('Schließen')}</button>
    <button class="quiet" data-do="anyway">${t('Leinwand trotzdem öffnen')}</button></div>`;
  $('#phone').showModal();
  $('#phone').scrollTop = 0;
}

let wantsOnline = false;

/** Opens the window for the big screen. It belongs to this computer, whoever sits there. */
async function openGuessers() {
  // At once, because browsers allow it only right after a click.
  const url = `${location.pathname}#${localHash(session.code, 'raten')}`;
  const ready = localTokens(session.code).raten;
  const opened = window.open(ready ? url : '', `slopissage-${session.code}`, 'popup,width=1280,height=800');
  if (!opened) return toast(t('Der Browser hat das Fenster blockiert. Erlaube Pop-ups für diese Seite.'));
  if (ready) return;
  try {
    const { token } = await post(`/api/rooms/${session.code}/join`, { screen: true });
    localStorage.setItem(`local-${session.code}`, JSON.stringify({ raten: token }));
    opened.location.href = url;
  } catch (error) {
    opened.close();
    toast(error.message);
  }
}

const screens = () => state.players.filter((p) => p.shared && !p.desk && p.online);
const company = () => state.players.some((p) => p.name);
const visitor = () => !state.you.shared && !state.you.name;

/** The Slopkünstler of a team, which may be the window at the computer. */
const artistOf = (team) => state.players.find((p) => p.seats.includes(team));

/** What is different in the lobby of the window at the computer. */
function setup() {
  return `<div class="plaque setup">
    <div><h2>${t('Leinwand')}</h2>
      <p>${t('Zieh das Fenster auf Fernseher, Beamer oder Touchscreen. Dieses hier zeigt den Slopkünstlern die Farben, also gut abschirmen.')}</p></div>
    ${state.you.hasScreen ? `<p class="ready">${t('✓ Leinwand ist offen')}</p>` : `<button class="main" data-do="guessers">${t('Leinwand öffnen')}</button>`}</div>`;
}

/** Does a team have nobody to guess as long as the big screen is closed? */
const needsScreen = () => !screens().length && (state.duo ? ['red'] : ['red', 'blue']).some((team) => !state.players.some((p) => p.team === team && !p.seats.length));

// The guessers' window: fills any screen and never scrolls. On a touchscreen they can guess right there.

const SLIDE = 7000;
let slide = 0;
let slideTimer;

/** Shows the past pictures one after the other, from the newest on. */
function restartSlides() {
  slide = 0;
  clearInterval(slideTimer);
  slideTimer = setInterval(() => {
    slide++;
    if (side === 'raten' && state?.game) render(state);
  }, SLIDE);
}

function screenLobby() {
  return `
    <section class="welcome">
      <div class="frame"><div class="title"><h1>Slopissage</h1><p>${t('KI-Kunst zum Fremdschämen')}</p></div></div>
      ${!state.settings.showCode ? `<p class="soon">${t('Gleich geht es los')}</p>` : `<div class="join">${qrSvg(t('QR-Code zum Mitspielen'), 16)}
        <div><p>${t('Mitspielen am eigenen Gerät')}</p><b>${esc(location.host)}</b><p>${t('Raum')} <b class="room">${state.code}</b></p></div></div>`}
    </section>
    <section class="plaque howto">
      <h2>${t('So wird gespielt')}</h2>
      <ol>${state.duo ? `
        <li>${t('Der Slopkünstler kennt eure 9 Wörter und lässt eine schlechte KI Bilder dazu malen.')}</li>
        <li>${t('Wer rät, sieht nur das Bild und wie viele Wörter gemeint sind.')}</li>
        <li>${t('Nach jedem Zug deckt die Kritikerin eigene Karten auf. Liegen alle 8 offen, ist die Ausstellung geplatzt.')}</li>
        <li>${t('Neu prompten schenkt ihr eine Karte. Die schwarze Karte verliert sofort.')}</li>` : `
        <li>${t('Zwei Teams suchen ihre Wörter unter 25 Karten.')}</li>
        <li>${t('Euer Slopkünstler kennt sie und lässt eine schlechte KI ein Bild dazu malen.')}</li>
        <li>${t('Ihr seht nur das Bild und wie viele Wörter gemeint sind. Ruft, welche Karten es sein könnten!')}</li>
        <li>${t('Fremde und neutrale Karten beenden den Zug. Die schwarze Karte verliert das Spiel.')}</li>`}
      </ol>
    </section>
    <section class="chosen">${settingsBar()}</section>`;
}

const chips = (guesses) => guesses.map((g) => `<span class="chip ${g.kind}">${esc(g.word)}</span>`).join('');
const wordCount = (n) => plural(n, t('Wort'), t('Wörter'));

/** A spinner only for the picture that is being painted right now, the next ones just have a number. */
const unpainted = (i, done) => (i === done ? '<div class="blank painting"><i></i></div>' : `<div class="blank queued">${i + 1}</div>`);

/** One cell per picture: a spinner until it is painted, then a covered picture. */
function progressGrid({ done, count }) {
  const cells = Array.from({ length: count }, (_, i) => {
    if (i >= done) return unpainted(i, done);
    return `<div class="covered ${i === done - 1 ? 'new' : ''}">?</div>`;
  });
  return `<div class="progress" data-count="${count}">${cells.join('')}</div>`;
}

/** At the end also the saved pictures that nobody has seen yet, before all others. */
const unseen = () => (state.phase === 'over' ? state.game.saved.filter((s) => !state.game.history.some((c) => c.image === s.image)) : []);

/** Who likes a picture, for the big screen. */
function heartLine(image) {
  const { hearts, by } = state.game.saved.find((s) => s.image === image) ?? {};
  return hearts ? `<span class="fans">${HEART} ${by.length ? by.map(esc).join(', ') : hearts}</span>` : '';
}

function screenStage() {
  const { game, phase } = state;
  const past = [...unseen(), ...[...game.history].reverse()];
  let art;
  if (phase === 'guess') {
    art = `<img src="/img/${game.clue.image}" alt="${t('Der gemalte Hinweis')}">`;
  } else if (phase === 'critic') {
    art = `${criticArt()}<div class="caption"><q>${esc(t(game.critic.quip))}</q></div>`;
  } else if (game.painting?.count > 1) {
    art = progressGrid(game.painting);
  } else if (past.length) {
    const c = past[slide % past.length];
    art = `<img src="/img/${c.image}" alt="${t('Früherer Hinweis')}">
      <div class="caption"><b class="chip ${c.team}">${c.guesses ? clueTitle(c) : t('Nie gezeigt')}</b> ${chips(c.guesses ?? [])}
        ${c.prompt ? `<q>${esc(c.prompt)}</q>` : ''}${heartLine(c.image)}</div>`;
  } else if (phase === 'painting') {
    art = '<div class="blank painting"><i></i></div>'; } else { art = `<div class="blank"><strong>${t('Hier hängt gleich Kunst')}</strong><span>${t('Oder etwas in der Art.')}</span></div>`;
  }

  let label;
  if (phase === 'guess') {
    const left = game.clue.guessesLeft;
    label = `<h2 class="${game.turn}">${guessTitle()}</h2>
      <p class="count"><b>${game.clue.number}</b> ${game.clue.number === 1 ? t('Wort') : t('Wörter')} <small>${t('noch {guesses}', { guesses: plural(left, t('Versuch'), t('Versuche')) })}</small></p>
      ${passButton()}`;
  } else if (phase === 'over') {
    const [title, why] = outcome();
    label = `<h2 class="${game.winner}">${title}</h2><p>${why}</p>${state.duo ? `<p>${record()}</p>` : ''}`;
  } else if (phase === 'critic') {
    label = `<h2 class="blue">${t('Die Kritikerin ist dran')}</h2><p>${criticText()}</p>`;
  } else {
    const { done, count } = game.painting ?? {};
    const doing = {
      clue: t('Der Slopkünstler denkt sich einen Prompt aus.'),
      painting: count > 1 ? t('Die KI malt: {done} von {count} Bildern fertig.', { done, count }) : t('Die KI malt …'),
      review: count > 1 ? t('Alle Bilder sind fertig. Der Slopkünstler sucht eins aus.') : t('Der Slopkünstler begutachtet das Ergebnis.'),
    }[phase];
    label = `<h2 class="${game.turn}">${turnTitle()}</h2><p>${doing}</p>`;
  }
  return `<div class="fit"><div class="frame"><div class="art">${art}</div></div></div><div class="plaque">${label}</div>`;
}

/** The way into the running game, for everyone who can see the big screen. */
const entry = () => `<button data-do="invite" title="${t('QR-Code zum Mitspielen')}">${qrSvg(t('QR-Code zum Mitspielen'), 16)}<span>${t('Mitspielen')}<b>${state.code}</b></span></button>`;

/** The past pictures. Their row is there from the start, so that nothing moves when the first one comes. */
function screenStrip() {
  const { game, phase } = state;
  const past = [...unseen(), ...game.history.slice(0, phase === 'guess' ? -1 : undefined).reverse()];
  if (!past.length) return `<p class="none">${t('Hier sammeln sich eure Werke.')}</p>`;
  return `<ul>${past.map((c) => `<li class="${c.team}"><img src="/img/${c.image}" alt="">
    <div><b>${c.guesses ? clueTitle(c) : t('Nie gezeigt')}</b><p>${chips(c.guesses ?? [])}</p></div></li>`).join('')}</ul>`;
}

/** Lets the strip wander if it is longer than the screen is wide. */
function moveStrip() {
  const list = $('#past ul');
  if (!list) return;
  const hidden = Math.max(0, list.scrollWidth - $('#past').clientWidth);
  list.style.setProperty('--hidden', `${-hidden}px`);
  list.style.animationDuration = `${10 + hidden / 25}s`;
  list.classList.toggle('moving', hidden > 0); } function renderScreen(before) { if (!state.game) return put('#main', screenLobby()); put('#main', '<section id="stage"></section><section id="board"></section><section id="strip"><div id="past"></div><div id="entry"></div></section>');
  put('#stage', screenStage());
  put('#board', board(before));
  put('#past', screenStrip());
  put('#entry', state.settings.showCode ? entry() : '');
  moveStrip();
}

addEventListener('resize', moveStrip);

let toastTimer;
function toast(text) {
  $('#toast').textContent = text;
  $('#toast').classList.add('on');
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => $('#toast').classList.remove('on'), 4500);
}

// --- rendering ---

/** Replaces a region only if it changed, so that typing survives updates of other regions. */
function put(selector, html) {
  const element = $(selector);
  if (element.lastHtml === html) return;
  const typing = element.contains(document.activeElement) && document.activeElement.id ? document.activeElement : null;
  const { id, selectionStart, selectionEnd } = typing ?? {};
  element.innerHTML = html;
  element.lastHtml = html;
  if (!typing) return;
  $(`#${id}`)?.focus({ preventScroll: true });
  if (['prompt', 'name'].includes(id) && $(`#${id}`)) {
    $(`#${id}`).value = typing.value;
    $(`#${id}`).setSelectionRange(selectionStart, selectionEnd);
  }
}

let page; // what is being shown

function render(before) {
  const screen = !state ? 'home' : state.phase === 'lobby' ? 'lobby' : 'play';
  document.body.dataset.screen = screen;
  document.body.dataset.side = side ?? '';
  document.body.dataset.turn = (state?.phase === 'over' ? state.game.winner : state?.game?.turn) ?? '';
  findWork();
  put('#top', state ? topBar() : '');
  if (state && side === 'raten') return renderScreen(before);
  if (screen === 'home') put('#main', home());
  if (screen === 'lobby') put('#main', lobby());
  if (screen === 'play') {
    put('#main', `<section id="stage"><div id="now"></div><div id="work"></div><div id="other"></div></section><section id="board"></section><section id="options" aria-label="${t('Einstellungen')}"></section><section id="below"></section>`);
    put('#now', now());
    put('#work', work ? workspace() : '');
    put('#other', otherArtist());
    if (draft !== null && $('#prompt') && $('#prompt').value !== draft) $('#prompt').value = draft;
    showNumbers();
    showChosen();
    put('#options', (state.you.desk ? '' : settingsBar()) + stopButton());
    put('#board', board(before));
    put('#below', below());
  }

  // All pages are one document, so a new one would start where the last one was scrolled to.
  const next = state ? `${state.code} ${screen}` : `home ${roomInUrl()}`;
  if (page !== undefined && page !== next) scrollTo(0, 0);
  page = next;
}

// The pictures are painted on a computer that isn't always on.
const closed = () => `<p class="closed"><b>${t('Das Atelier hat geschlossen.')}</b> ${t('Gerade ist kein Rechner da, der malen kann. Schaut später noch einmal vorbei.')}</p>`;
let studioOpen = true;

async function askStudio() {
  try {
    studioOpen = (await (await fetch('/api/status')).json()).open;
  } catch {
    return;
  }
  if (!state) render();
}

/** About a Slopkünstler whom everyone is waiting for. In the lobby it stands next to their name. */
function voteButton({ team, votes, needed, canVote, voted }) {
  const count = t('{votes} von {needed} Stimmen', { votes, needed });
  return canVote ? `<button data-do="vote" data-team="${team}" aria-pressed="${voted}">${voted ? t('Doch nicht ersetzen') : t('Ersetzen')} (${count})</button>` : `<span>${count}</span>`;
}

function notices() {
  const { drowsy, asleep, stuck, phase, you } = state;
  const all = [];
  if (drowsy) all.push(`<b>${t('Bist du noch da?')}</b> ${t('Alle warten auf dich. Sonst können die anderen dich gleich ersetzen.')} <button data-do="alive">${t('Ich bin da')}</button>`);
  if (phase !== 'lobby') {
    for (const sleeper of asleep.filter((s) => !you.seats.includes(s.team))) {
      all.push(`${t('{name} rührt sich nicht mehr.', { name: `<b>${sleeper.name ? esc(sleeper.name) : masterName()}</b>` })} ${voteButton(sleeper)}`);
    }
  }
  if (you.desk && phase !== 'lobby' && !you.hasScreen) all.push(`<b>${t('Die Leinwand ist zu.')}</b> <button data-do="guessers">${t('Leinwand öffnen')}</button>`);
  if (stuck) all.push(`<b>${t(stuck)}</b> ${you.team ? `<button data-do="lobby">${t('Spiel abbrechen, zurück zur Lobby')}</button>` : ''}`);
  return all.map((html) => `<div class="notice" role="status">${html}</div>`).join('');
}

function topBar() {
  const { game, code, you } = state;
  const role = you.seats.length ? (state.duo || you.seats.length > 1 ? t('Slopkünstler') : t('Slopkünstler {team}', { team: t(TEAM[you.seats[0]]) }))
    : you.desk || !you.team ? t('schaut zu') : state.duo ? t('rät') : t('Team {team}', { team: t(TEAM[you.team]) });
  return `
    <header>
      ${side === 'raten' ? '' : `<button class="code" data-do="invite" title="${t('Andere einladen')}"><small>${t('Raum')}</small> ${code}</button>`}
      ${game ? `<div class="score">
        <span class="red">${game.left.red}<small> ${state.duo ? t('Eure') : t('Rot')}</small></span>
        <span class="blue">${game.left.blue}<small> ${state.duo ? t('Kritikerin') : t('Blau')}</small></span>
      </div>` : ''}
      ${side === 'raten' ? '' : `<div class="me">${you.desk ? t('An diesem Rechner') : esc(you.name)}<small class="${you.team ?? ''}">${role}</small></div>`}
      ${side === 'raten' ? '' : `<button class="quiet sound" data-do="sound" aria-pressed="${!muted()}" aria-label="${t('Ton')}" title="${muted() ? t('Ton einschalten') : t('Ton ausschalten')}">
        <svg viewBox="0 0 24 24" aria-hidden="true"><path d="M3 9v6h4l6 5V4L7 9z" fill="currentColor"/><path d="${muted() ? 'M16 9l6 6M22 9l-6 6' : 'M16 8.5a5 5 0 0 1 0 7M18.5 5.5a9 9 0 0 1 0 13'}" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round"/></svg></button>`}
      ${side === 'raten' ? `<button class="quiet" data-do="fullscreen">${t('Vollbild')}</button>` : !you.desk || (game ? state.players.some((p) => p.team) : company()) ? `<button class="quiet" data-do="leave">${t('Verlassen')}</button>` : game ? `<button class="quiet" data-do="stop">${t('Spiel abbrechen')}</button>`
        : `<button class="quiet" data-do="quit">${t('Slopissage beenden')}</button>`}
    </header>
    <p class="lost">${t('Verbindung unterbrochen, ich versuche es weiter.')}</p>
    ${state.open ? '' : closed()}${notices()}`;
}

const MODE_ART = {
  // a big screen with a small one in front of it
  local: `<svg viewBox="0 0 200 90" aria-hidden="true"><rect x="42" y="4" width="116" height="62" rx="3" class="gold"/><rect x="48" y="10" width="104" height="50" class="screen"/>
    <path d="M60 50c12-34 22 14 34-10s22 14 44-14" class="squiggle"/><rect x="78" y="58" width="44" height="26" rx="2" class="ink"/><rect x="82" y="62" width="36" height="18" class="paper"/><path d="M68 86h64" class="line"/></svg>`,
  // several devices connected to each other
  online: `<svg viewBox="0 0 200 90" aria-hidden="true"><path d="M42 48 100 24l58 24" class="line dashed"/><rect x="72" y="6" width="56" height="38" rx="3" class="gold"/><rect x="77" y="11" width="46" height="28" class="screen"/>
    <path d="M83 33c6-18 11 8 17-5s10 7 17-7" class="squiggle"/><rect x="26" y="38" width="28" height="48" rx="4" class="red"/><rect x="30" y="44" width="20" height="34" class="paper"/><rect x="146" y="38" width="28" height="48" rx="4" class="blue"/><rect x="150" y="44" width="20" height="34" class="paper"/></svg>`,
};

const galleryButton = () => `<button class="to-gallery" data-do="gallery">${t('Deine Galerie')}${galleryCount() ? ` · ${galleryCount()}` : ''}</button>`;

/** Shown on the home page, which everybody passes. */
const languageSwitch = () => `<div class="languages" role="group" aria-label="${t('Sprache')}">${Object.entries(LANGUAGES)
  .map(([code, name]) => `<button lang="${code}" data-do="language" data-code="${code}" aria-pressed="${code === currentLanguage()}">${name}</button>`)
  .join('')}</div>`;

/** Texts of index.html and everything else that is not rendered anew all the time. */
function applyLanguage() {
  document.documentElement.lang = currentLanguage();
  for (const element of document.querySelectorAll('[data-t]')) element.textContent = t(element.dataset.t);
  for (const element of document.querySelectorAll('[data-t-label]')) element.setAttribute('aria-label', t(element.dataset.tLabel));
}

function home() {
  const invited = roomInUrl();
  const last = localStorage.getItem(lastRoom);
  const name = esc(localStorage.getItem(`name-${slot}`) ?? '');
  const nameField = `<label>${t('Dein Name')} <input id="name" maxlength="20" autocomplete="nickname" value="${name}" required></label>`;
  return `
    <div class="home ${invited ? '' : 'wide'}">
      <div class="tools">${galleryButton()}${languageSwitch()}</div>
      ${studioOpen ? '' : closed()}
      <div class="frame"><div class="title"><h1>Slopissage</h1><p>${t('KI-Kunst zum Fremdschämen')}</p></div></div>
      ${last && !invited ? `<button class="main" data-do="back" data-code="${last}">${last.startsWith('local') ? t('Zurück zum Spiel an diesem Rechner') : t('Zurück in Raum {code}', { code: last })}</button>` : ''}
      ${invited ? `<form class="plaque" data-form="join">${visit.code === invited && visit.running ? `<h2>${t('In Raum {code} läuft gerade ein Spiel', { code: invited })}</h2>
        <p>${t('Schau zu und zeig den anderen, welche Karten du wählen würdest. Ab der nächsten Runde kannst du mitspielen.')}</p>
        <button type="button" class="main" data-do="watch" data-code="${invited}">${t('Zuschauen')}</button>
        <details><summary>${t('Du hast schon mitgespielt?')}</summary><div>${nameField}<button>${t('Zurück ins Spiel')}</button></div></details>`
        : `<button type="button" class="main" data-do="watch" data-code="${invited}">${t('Raum {code} betreten', { code: invited })}</button>`}
        ${onPhone() ? '' : `<div class="or">${t('oder')}</div><button type="button" data-do="desk" data-code="${invited}">${t('Mit Leinwand spielen')}</button>
          <p class="hint">${t('Ein eigenes Fenster kommt auf den großen Bildschirm. An diesem hier könnt ihr prompten, wenn ein Platz frei ist.')}</p>`}
        <button type="button" class="quiet" data-do="forget">${t('Zur Startseite')}</button></form>` : `<div class="modes">
        <section class="plaque">
          ${MODE_ART.local}
          <h2>${t('Vor der Leinwand')}</h2>
          <p>${t('Ihr sitzt zusammen und ratet laut. Ein Fenster kommt auf Fernseher, Beamer oder Touchscreen, am anderen wird gepromptet.')}</p>
          <ul class="needs">
            <li>${t('Ein Rechner mit zweitem Bildschirm')}</li>
            <li>${t('Ab zwei Leuten, besser mehr')}</li>
            <li>${t('Wer will, kommt mit eigenem Gerät dazu')}</li>
          </ul>
          <button class="main" data-do="local">${t('Mit Leinwand spielen')}</button>
        </section>
        <form class="plaque" data-form="create">
          ${MODE_ART.online}
          <h2>${t('Online')}</h2>
          <p>${t('Ab zwei Leuten, alle am eigenen Gerät, egal ob Handy oder Rechner. Ihr trefft euch in einem Raum mit Code.')}</p>
          ${nameField}
          <button class="main">${t('Neuen Raum öffnen')}</button>
          <div class="or">${t('oder einem Raum beitreten')}</div>
          <div class="row"><input id="code" maxlength="4" placeholder="${t('Code')}" aria-label="${t('Raumcode')}" autocomplete="off" autocapitalize="characters">
          <button type="button" data-do="join">${t('Beitreten')}</button></div>
        </form>
      </div>`}
      <details class="plaque rules"><summary>${t('Spielregeln')}</summary>
        <p>${t('Zwei Teams suchen ihre Wörter auf einem Tisch mit 25 Karten. Hinweise gibt es nur als schlechte KI-Bilder.')}</p>
        <h3>${t('Die Teams')}</h3>
        <p>${t('Jedes Team hat einen Slopkünstler, alle anderen raten. Nur die Slopkünstler sehen, welche Karte wem gehört: 9 dem Team, das anfängt, 8 dem anderen, 7 sind neutral und eine ist schwarz.')}</p>
        <h3>${t('Ein Zug')}</h3>
        <ol>
          <li>${t('Der Slopkünstler schreibt einen Prompt, der zu möglichst vielen eigenen Wörtern passt, und wählt deren Anzahl.')}</li>
          <li>${t('Die Bild-KI malt. Gibt es mehrere Bilder, sucht der Slopkünstler eins aus.')}</li>
          <li>${t('Das Team sieht nur das Bild und die Anzahl, nicht den Prompt, und deckt nacheinander Karten auf. Eine muss es sein, höchstens eine mehr als die Anzahl.')}</li>
          <li>${t('Eigenes Wort: weiterraten oder den Zug beenden. Neutrales oder fremdes Wort: Der Zug ist vorbei.')}</li>
        </ol>
        <p>${t('Währenddessen kann der andere Slopkünstler schon vorarbeiten. Beide sehen, was der andere promptet und malen lässt, und können mit dem Herz Bilder fürs Ende merken, auch solche, die nie gezeigt werden.')}</p>
        <p>${t('Wer erst während des Spiels dazukommt, schaut zu und tippt an, welche Karten er wählen würde. An den Karten steht dann, wie viele dafür sind.')}</p>
        <p>${t('Auch alle anderen können Bildern ein Herz geben. Am Ende seht ihr eure Lieblingswerke, die beliebtesten zuerst.')}</p>
        <h3>${t('Das Ende')}</h3>
        <p>${t('Es gewinnt das Team, dessen Wörter zuerst alle aufgedeckt sind. Wer die schwarze Karte aufdeckt, verliert sofort. Danach werden alle Prompts verraten.')}</p>
        <h3>${t('Zu zweit')}</h3>
        <p>${t('Einer promptet, einer rät, und ihr spielt zusammen gegen die Kritikerin. Ihr habt 9 rote Wörter, sie hat 8 blaue. Nach jedem eurer Züge deckt sie eigene Karten auf: gnädig eine, streng abwechselnd eine und zwei, gnadenlos immer zwei. Sind alle ihre Karten offen, bevor ihr fertig seid, ist die Ausstellung geplatzt. Erwischt ihr selbst eine blaue, helft ihr ihr. Jedes neue Prompten schenkt ihr sofort eine Karte. Gewinnt ihr, zählt, wie viele ihrer Karten noch verdeckt sind. Danach tauscht ihr die Rollen.')}</p>
        <h3>${t('Einstellungen')}</h3>
        <p>${t('In der Lobby legt ihr fest, wie schlecht die KI malt, wie viele Bilder sie pro Prompt liefert, ob man neu prompten darf und ob Wörter vom Tisch im Prompt stehen dürfen.')}</p>
      </details>
      <footer><p>${t('Ideen, Anregungen oder einen Fehler gefunden? Gern als {link}.', { link: `<a href="https://github.com/soerface/slopissage/issues">${t('Issue auf GitHub')}</a>` })}</p>
        ${t('Von {name}', { name: '<a href="https://soerface.de">soerface</a>' })} · <a href="https://github.com/soerface/slopissage">${t('Quellcode auf GitHub')}</a> · Powered by Stability AI</footer>
    </div>`;
}

function person(p) {
  if (p.shared) return `<li class="${p.online ? '' : 'away'}">${!p.desk ? t('Leinwand') : p.id === state.you.id ? t('An diesem Rechner') : t('Am Rechner')}${p.online ? '' : ` <small>${t('(weg)')}</small>`}</li>`;
  return `<li class="${p.online ? '' : 'away'}">${esc(p.name)}${p.id === state.you.id ? ` <small>${t('(du)')}</small>` : ''}${p.online ? '' : ` <small>${t('(weg)')}</small>`}</li>`;
}

/** A name in the lobby. */
function chip(p) {
  const name = !p.shared ? esc(p.name) : !p.desk ? t('Leinwand') : p.id === state.you.id ? t('An diesem Rechner') : t('Am Rechner');
  return `<li class="${p.id === state.you.id ? 'you' : ''} ${p.online ? '' : 'away'}">${name}${p.online ? '' : ` <small>${t('(weg)')}</small>`}</li>`;
}

/** The place of the Slopkünstler is also the button to take it. */
function artistSeat(team) {
  const { you } = state;
  const master = artistOf(team);
  const name = master && (master.desk ? (master.id === you.id ? t('An diesem Rechner') : t('Am Rechner')) : esc(master.name));
  const seat = (kind, action, small, text) => `<button class="seat ${kind}" ${action} ${kind === 'mine' ? 'aria-pressed="true"' : ''}><small>${small}</small><b>${text}</b></button>`;
  const sit = `data-do="sit" data-team="${team}"`;
  if (you.seats.includes(team)) return seat('mine', you.desk ? `${sit} title="${t('Platz wieder freigeben')}"` : 'disabled', t('Slopkünstler'), `✓ ${name}`);
  if (master?.online && !master.desk) return seat('taken', 'disabled', t('Slopkünstler'), name);
  // Who is there may be away, or a computer, which leaves the seat to anyone.
  return seat('', `${sit} data-master="1"`, [t('Slopkünstler'), master && `${name}${master.online ? '' : ` ${t('(weg)')}`}`].filter(Boolean).join(': '), you.desk ? t('Hier am Rechner prompten') : t('Ich prompte'));
}

/** All buttons are always there and above the names, so that they stay where they are. */
function teamPanel(team) {
  const { players, you } = state;
  const master = artistOf(team);
  const guessers = [...players.filter((p) => p.team === team && !p.seats.length), ...screens().slice(0, 1)];
  const guesses = you.team === team && !you.master;
  return `
    <section class="team ${team}">
      <h2>${state.duo ? (screens().length || you.desk ? t('Euer Team') : t('Ihr zwei')) : t('Team {team}', { team: t(TEAM[team]) })}</h2>
      ${artistSeat(team)}
      ${you.desk ? '' : `<button class="seat low ${guesses ? 'mine' : ''}" ${guesses ? 'disabled aria-pressed="true"' : `data-do="sit" data-team="${team}"`}><b>${guesses ? `✓ ${t('Du rätst')}` : t('Ich rate')}</b></button>`}
      <h3>${t('Rät mit')}</h3>
      <ul class="names">${guessers.map(chip).join('') || `<li class="empty">${t('noch niemand')}</li>`}</ul>
      ${state.asleep.filter((s) => s.team === team && master?.online && master.id !== you.id).map(voteButton).join('')}
    </section>`;
}

const visitors = () => plural(state.visitors, t('Zuschauer|einer'), t('Zuschauer|mehrere'));

/** How many only watch, and the button to do so. */
function watchers() {
  const { you } = state;
  const watches = !you.team;
  return `<section class="watchers">${you.desk ? ''
    : `<button class="seat low ${watches ? 'mine' : ''}" ${watches ? 'disabled aria-pressed="true"' : 'data-do="sit" data-team=""'}><b>${watches ? `✓ ${t('Du schaust zu')}` : t('Nur zuschauen')}</b></button>`}
    <p>${visitors()}</p></section>`;
}

function choice(key, label, options) {
  return `<fieldset><legend>${t(label)}</legend><div class="choice">${options
    .map(([value, text]) => `<button data-do="set" data-key="${key}" data-value='${JSON.stringify(value)}' aria-pressed="${state.settings[key] === value}">${t(text)}</button>`)
    .join('')}</div></fieldset>`;
}

const SETTINGS = {
  mode: ['Spielart', [['teams', 'Zwei Teams'], ['duo', 'Zu zweit']]],
  critic: ['Kritikerin', [['mild', 'Gnädig'], ['strict', 'Streng'], ['brutal', 'Gnadenlos']]],
  quality: ['Bildqualität', [['good', 'Gut'], ['bad', 'Mies'], ['worst', 'Unterirdisch']]],
  pictures: ['Bilder pro Prompt', [[1, '1'], [2, '2'], [4, '4']]],
  rerolls: ['Neu prompten, wenn nichts taugt', [[0, 'Nie'], [1, '1-mal'], [2, '2-mal']]],
  openWords: ['Offene Wörter im Prompt', [[true, 'Erlaubt'], [false, 'Verboten']]],
  lang: ['Wörter|Einstellung', [['de', 'Deutsch'], ['en', 'Englisch']]],
  showCode: ['QR-Code auf der Leinwand', [[true, 'Zeigen'], [false, 'Verbergen']]],
};

/** Those that matter in the chosen mode. */
const settings = () => Object.entries(SETTINGS).filter(([key]) => (key === 'critic' ? state.settings.mode === 'duo' : key !== 'showCode' || (state.phase === 'lobby' && state.players.some((p) => p.shared))));

/** To stop the running game. At the desk it is in the top bar if nobody else is there. */
function stopButton() {
  const { phase, you, players } = state;
  return phase !== 'over' && (you.desk ? players.some((p) => p.team) : you.team) ? `<button data-do="stop">${t('Spiel abbrechen')}</button>` : '';
}

/** The settings of the running game, read-only. */
function settingsBar() {
  return `<dl>${settings().filter(([key]) => key !== 'showCode').map(([key, [label, options]]) => {
    const text = options.find(([value]) => value === state.settings[key])[1];
    return `<div><dt>${t(label)}</dt><dd>${t(text)}</dd></div>`;
  }).join('')}</dl>`;
}

function lobby() {
  const missing = state.missing ? t(state.missing) : state.you.desk && needsScreen() ? t('Die Leinwand ist noch zu.') : '';
  return `
    <div class="lobby">${state.you.desk ? setup() : ''}${visitor() ? `<div class="plaque"><label>${t('Dein Name')} <input id="name" maxlength="20" autocomplete="nickname" value="${esc(localStorage.getItem(`name-${slot}`) ?? '')}"></label>
        <p class="hint">${t('Gib deinen Namen ein und such dir ein Team aus.')}</p></div>` : ''}
      <div class="teams">${teamPanel('red')}${state.duo ? `<section class="team blue"><h2>${t('Die Kritikerin')}</h2>
        <div class="art still">${criticArt()}</div><p>${record() || t('Sie wartet schon darauf, eure Ausstellung zu verreißen.')}</p></section>` : teamPanel('blue')}</div>
      ${watchers()}
      ${visitor() ? settingsBar() : `<div class="plaque settings">
        ${settings().map(([key, [label, options]]) => choice(key, label, options)).join('')} </div>`}
      <div class="go">
        ${visitor() ? '' : `<button class="main" data-do="start" ${missing ? 'disabled' : ''}>${t('Spiel starten')}</button>`}
        <p>${missing || t('Alle da, es kann losgehen.')}</p>
        <button data-do="invite">${t('Andere einladen')}</button>
      </div>
    </div>`;
}

const HEART = '<svg class="heart-icon" viewBox="0 0 24 24" aria-hidden="true"><path d="M12 20.5C5 15.5 2.5 12 2.5 8.3A4.9 4.9 0 0 1 12 6.5a4.9 4.9 0 0 1 9.5 1.8c0 3.700-2.5 7.2-9.5 12.2z"/></svg>';

/** A picture to enlarge, or to choose if it has a `pick`. Everyone can give it a heart. */
function pic(id, label, pick) {
  const image = `<img src="/img/${id}" alt="${label}">`;
  const button = pick === undefined
    ? `<button class="art" data-do="zoom" aria-label="${t('Bild vergrößern')}">${image}</button>`
    : `<button class="art" data-do="choose" data-pick="${pick}">${image}</button>`;
  const { hearts, mine, by } = state.game.saved.find((s) => s.image === id) ?? { hearts: 0, mine: false, by: [] };
  const title = [mine ? t('Gefällt mir nicht mehr') : t('Gefällt mir, am Ende zeigen'), by.map(esc).join(', ')].filter(Boolean).join(' · ');
  return `<div class="pic">${button}<button class="heart ${hearts ? 'some' : ''}" data-do="save" data-image="${id}" aria-pressed="${mine}" aria-label="${title}" title="${title}">${HEART}<small>${hearts || ''}</small></button></div>`;
}

const picture = (id) => `<div class="frame">${pic(id, t('Der gemalte Hinweis'))}</div>`;
const thumbs = (images, ready = null) => (images.length
  ? `<div class="thumbs">${images.map((id, i) => pic(id, t('Bild {n}', { n: i + 1 })).replace('class="pic"', `class="pic ${i === ready ? 'ready-pic' : ''}"`)).join('')}</div>` : '');

const enemy = (team) => (team === 'red' ? 'blue' : 'red');

/** Finds out what this window works on. Typed text and choices are kept until the clue is shown. */
function findWork() {
  const { game, phase, you, duo } = state ?? {};
  work = null;
  if (!game || !you.master || side === 'raten' || ['over', 'critic'].includes(phase)) return;
  const active = ['clue', 'painting', 'review'].includes(phase);
  // If both share the keyboard at the desk, the other one starts when the first is done.
  const other = you.seats.find((team) => team !== game.turn);
  if (you.seats.includes(game.turn) && active) work = { team: game.turn, clue: game.clue, step: phase, active: true };
  else if (!duo && other) work = { team: other, clue: game.next, step: game.next?.step ?? 'clue', active: false };
  else return;

  const key = [state.code, game.cards[0].word, work.team, game.history.filter((c) => c.team === work.team).length].join();
  if (key !== workKey) {
    workKey = key;
    const kept = JSON.parse(sessionStorage.getItem('work') ?? '{}'); // see outdatedPage
    ({ number, draft, chosen } = kept.workKey === key ? kept : { number: null, draft: null, chosen: null });
    sessionStorage.removeItem('work');
  }
  if (work.step !== 'clue') draft = null; // it has been sent
  if (work.step !== 'review') chosen = null;
  if (work.clue?.outdated) number ??= work.clue.number;
}

function workspace() {
  const { clue, step } = work;
  if (step === 'clue') return promptForm();
  if (step === 'review') return review();
  if (clue.count === 1) {
    return `<div class="frame"><div class="blank painting"><i></i><strong>${t('Die KI malt')}</strong><span>${t('Erwartet nicht zu viel.')}</span></div></div>`;
  }
  const done = clue.images.length;
  const cells = Array.from({ length: clue.count }, (_, i) => (clue.images[i] ? pic(clue.images[i], t('Bild {n}', { n: i + 1 })) : unpainted(i, done)));
  return `<div class="frame"><div class="picks">${cells.join('')}</div></div>
    <div class="plaque"><h2>${t('Die KI malt')}</h2><p>${t('{done} von {count} Bildern fertig. Gleich kannst du eins aussuchen.', { done, count: clue.count })}</p></div>`;
}

const numbers = () => `<div class="numbers" role="group" aria-labelledby="numlabel">${NUMBERS
  .map((n) => `<button type="button" data-do="number" data-n="${n}">${n}</button>`).join('')}</div>`;

function review() {
  const { clue, team, active } = work;
  const several = clue.images.length > 1;
  const pictures = several
    ? `<div class="frame"><div class="picks" role="group" aria-label="${t('Bilder zur Auswahl')}">${clue.images
        .map((id, i) => pic(id, t('Bild {n}', { n: i + 1 }), i)).join('')}</div></div>`
    : picture(clue.images[0]);
  const decided = !active && clue.ready !== null;
  const again = clue.outdated
    ? `<button data-do="reroll">${t('Kostenlos neu prompten')}</button>`
    : clue.rerollsLeft ? `<button data-do="reroll">${t('Neu prompten (noch {n}-mal)', { n: clue.rerollsLeft })}</button>${state.duo ? `<p class="hint">${t('Dafür deckt die Kritikerin sofort eine Karte auf.')}</p>` : ''}` : '';
  return `${pictures}
    <div class="plaque prompt ${team}">
      ${clue.outdated ? `<h2>${t('Passt das noch?')}</h2><p>${t('Inzwischen sind Wörter von euch aufgedeckt worden.')}</p>` : ''}
      ${clue.outdated && active ? `<span id="numlabel">${t('Wie viele Wörter meinst du?')}</span>${numbers()}`
        : `<p class="count"><b>${clue.number}</b> ${clue.number === 1 ? t('Wort') : t('Wörter')}</p>`}
      ${several ? `<p>${state.duo ? t('Welches Bild willst du zeigen?') : t('Welches Bild soll dein Team sehen?')}</p>` : ''}
      ${decided ? `<p class="ready">${t('✓ Wird gezeigt, sobald ihr dran seid')}</p><button data-do="undecide">${t('Doch noch überlegen')}</button>`
        : `<button class="main" data-do="show">${!active ? t('Zeigen, sobald wir dran sind') : several ? t('Dieses zeigen') : t('So zeigen')}</button>`}
      ${again}
      <p class="hint">${t('Prompt: {prompt}', { prompt: esc(clue.prompt) })}</p></div>`;
}

/** In short, what goes on while this window works on something else. */
function meanwhile() {
  const { game, phase, you } = state;
  const { clue } = game;
  const guess = phase === 'guess';
  const doing = {
    clue: () => t('{name} denkt sich einen Prompt aus.', { name: masterName() }),
    painting: () => t('Die KI malt: {done} von {count} Bildern fertig.', { done: clue.images.length, count: clue.count }),
    review: () => t('{name} sucht ein Bild aus.', { name: masterName() }),
    guess: () => `<b>${clue.number}</b> ${clue.number === 1 ? t('Wort') : t('Wörter')}, ${guessesLeft()}`,
  }[phase]();
  return `<div class="plaque meanwhile ${guess ? 'single' : ''}">
    ${guess ? pic(clue.image, t('Der gemalte Hinweis')) : ''}
    <div><h2 class="turn ${game.turn}">${guess ? guessTitle() : turnTitle()}</h2>
      <p>${doing}</p>
      ${clue && phase !== 'clue' ? `<p class="hint">${t('Prompt: {prompt}', { prompt: esc(clue.prompt) })}</p>` : ''}
      ${guess && you.desk ? `<p class="hint">${t('Klickt hier an, was euer Team ruft, und deckt es auf.')}</p>${passButton()}` : ''}</div>
    ${!guess && clue && phase !== 'clue' ? thumbs(clue.images) : ''}</div>`;
}

/** What the other Slopkünstler prepares, for the one whose team has the turn. */
function otherArtist() {
  const { game, you, phase } = state;
  const { next } = game;
  if (!next || you.seats.includes(next.team) || phase === 'over') return '';
  const doing = {
    clue: () => t('Es gibt gleich einen neuen Prompt.'),
    painting: () => t('Die KI malt: {done} von {count} Bildern fertig.', { done: next.images.length, count: next.count }),
    review: () => (next.ready === null ? t('Das Bild wird noch ausgesucht.') : t('Das Bild steht fest.')),
  }[next.step]();
  return `<div class="plaque meanwhile"><div><h2 class="turn ${next.team}">${t('Team {team} bereitet vor', { team: t(TEAM[next.team]) })}</h2>
    <p>${doing}</p><p class="hint">${t('Prompt: {prompt}', { prompt: esc(next.prompt) })}</p></div>${next.step === 'clue' ? '' : thumbs(next.images, next.ready)}</div>`;
}

function promptForm() {
  const { game, you } = state;
  const { clue, team, active } = work;
  const words = game.cards.filter((c) => c.kind === team && !c.revealed);
  return `
    <form class="plaque prompt ${team}" data-form="prompt">
      <h2>${you.seats.length > 1 ? t(active ? 'Team {team} promptet' : 'Team {team} arbeitet vor', { team: t(TEAM[team]) }) : t(team === 'red' ? t('Deine Wörter sind rot') : t('Deine Wörter sind blau'))}</h2>
      <p class="own">${words.map((c) => `<span class="chip ${team}">${esc(c.word)}</span>`).join(' ')}</p>
      ${active ? '' : `<p class="hint">${t('Ihr seid noch nicht dran, aber du kannst schon vorarbeiten.')}</p>`}
      ${state.duo ? `<p class="hint">${game.critic.words?.length ? `${t('Die Kritikerin hat zuletzt aufgedeckt: {words}.', { words: game.critic.words.map(esc).join(', ') })} ` : ''}${t('Nach diesem Zug deckt sie {cards} auf, {left} hat sie noch.', { cards: plural(game.critic.next, t('Karte'), t('Karten')), left: game.left.blue })}</p>` : ''}
      <label for="prompt">${t('Was soll die KI malen?')}</label>
      <textarea id="prompt" maxlength="300" rows="3" placeholder="a grumpy cat riding a toaster through space" required>${esc(clue?.prompt ?? '')}</textarea>
      <p class="hint">${t('Englisch versteht sie besser.')} ${state.settings.openWords ? '' : t('Offene Wörter vom Tisch sind verboten.')}</p>
      <span id="numlabel">${t('Wie viele Wörter meinst du?')}</span>
      ${numbers()}
      <button class="main">${t('Malen lassen')}</button>
    </form>`;
}

const empty = (title, text) => `<div class="frame"><div class="blank"><strong>${title}</strong><span>${text}</span></div></div>`;

const guessesLeft = () => t('noch {guesses}', { guesses: plural(state.game.clue.guessesLeft, t('Versuch'), t('Versuche')) });
const passButton = () => `<button data-do="pass" ${state.game.clue.guessed ? '' : 'disabled'}>${t('Zug beenden')}</button>`;

/** Who writes the prompts for the team that has the turn. */
function masterName() {
  const { game, duo } = state;
  const master = artistOf(game.turn);
  if (master?.desk) return duo ? t('Der Slopkünstler') : t('Slopkünstler {team}', { team: t(TEAM[game.turn]) });
  return master ? esc(master.name) : t('Der Slopkünstler');
}

function now() {
  const { game, phase, you, players } = state;
  const { clue } = game;
  const master = artistOf(game.turn);
  const takeOver = !visitor() && (you.desk ? !you.seats.includes(game.turn) : !you.master && you.team !== enemy(game.turn)) && (!master || !master.online)
    ? `<div class="plaque"><p>${master ? t('{name} ist gerade weg.', { name: masterName() }) : t('Wer übernimmt das Prompten?')}</p><button class="main" data-do="sit" data-team="${game.turn}" data-master="1">${t('Als Slopkünstler übernehmen')}</button></div>` : '';

  if (phase === 'over') {
    const [title, why] = outcome();
    const swap = state.duo && players.filter((p) => p.team === 'red').length === 2;
    const critic = state.duo && game.winner === 'blue' ? `<div class="frame"><div class="art still">${criticArt()}</div></div>` : '';
    return `${critic || (clue?.image ? picture(clue.image) : '')}
      <div class="plaque result ${game.winner}"><h2>${title}</h2><p>${why}</p>
      ${state.duo ? `<p class="hint">${record()}</p>` : ''}
      ${state.duo && you.desk && you.master ? `<p>${t('Tauscht jetzt die Plätze.')}</p>` : ''}
      ${you.team ? `<button class="main" data-do="lobby">${swap ? t('Neue Runde, Rollen getauscht') : t('Neue Runde')}</button>` : ''}</div>`;
  }
  if (phase === 'critic') {
    return `<div class="frame"><div class="art still">${criticArt()}</div></div>
      <div class="plaque"><h2>${t('Die Kritikerin ist dran')}</h2><p class="quip">${t('„{quip}“', { quip: esc(t(game.critic.quip)) })}</p><p>${criticText()}</p></div>`;
  }
  if (work?.active) return '';
  if (work) return meanwhile() + takeOver;
  if (!master && ['clue', 'review'].includes(phase)) return empty(turnTitle(), t('Gerade hat niemand den Pinsel in der Hand.')) + takeOver;
  if (phase === 'clue') return empty(turnTitle(), t('{name} denkt sich einen Prompt aus.', { name: masterName() })) + takeOver;
  if (phase === 'painting') {
    return `<div class="frame"><div class="blank painting"><i></i><strong>${t('Die KI malt')}</strong><span>${t('Erwartet nicht zu viel.')}</span></div></div>`;
  }
  if (phase === 'review') return empty(t('Bild ist fertig'), t('{name} überlegt noch, ob man das zeigen kann.', { name: masterName() })) + takeOver;

  const guessing = you.team === game.turn && (you.shared || !you.master);
  const task = you.shared ? t('Klick hier an, was gerufen wird, und deck es auf.') : you.mayHint ? t('Tipp an, was du wählen würdest. Die anderen sehen, wie viele dafür sind.') : guessing ? t('Tippt Karten an und deckt sie dann auf.') : `${guessTitle()}.`;
  return `${picture(clue.image)}
    <div class="plaque">
      ${you.shared ? `<h2 class="turn ${game.turn}">${guessTitle()}</h2>` : ''}
      <p class="count"><b>${clue.number}</b> ${clue.number === 1 ? t('Wort') : t('Wörter')} <small>${guessesLeft()}</small></p>
      <p>${task}</p>
      ${clue.prompt ? `<p class="hint">${t('Prompt: {prompt}', { prompt: esc(clue.prompt) })}</p>` : ''}
      ${guessing ? passButton() : ''}
    </div>`;
}

const EYE = '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M1.5 12S5.5 5 12 5s10.5 7 10.5 7-4 7-10.5 7S1.5 12 1.5 12z" fill="none" stroke="currentColor" stroke-width="2.5"/><circle cx="12" cy="12" r="3.5" fill="currentColor"/></svg>';

function board(before) {
  const { game, phase, you } = state;
  const guessing = phase === 'guess' && you.team === game.turn && (you.shared || !you.master);
  const choosing = guessing || (phase === 'guess' && you.mayHint);
  const cards = game.cards.map((card, i) => {
    const fresh = card.revealed && before?.game && before.game.cards[i].word === card.word && !before.game.cards[i].revealed;
    const classes = ['card', card.kind ?? '', card.revealed ? 'revealed' : '', fresh ? 'fresh' : '', card.marked ? 'marked' : card.marks.length ? 'guessed' : '', card.hints ? 'hinted' : ''];
    const size = card.word.length > 10 ? 'long' : card.word.length > 7 ? 'medium' : '';
    const marks = card.marks.length ? `<span class="marks">${card.marks.map((name) => (name ? esc(name) : t('Leinwand'))).join(', ')}</span>` : '';
    const label = `<span class="word ${size}">${esc(card.word)}</span>`;
    const kind = { red: t('rot'), blue: t('blau'), neutral: t('neutral'), black: t('schwarze Karte') }[card.kind];
    const hints = card.hints ? `<span class="hints" title="${t('So viele Zuschauer würden diese Karte wählen')}">${EYE}${card.hints}</span>` : '';
    const face = `${label}${marks}${hints}${kind ? `<span class="sr">, ${kind}${card.revealed ? `, ${t('aufgedeckt')}` : ''}</span>` : ''}`;
    return `<div class="${classes.join(' ').replace(/ +/g, ' ').trim()}">${choosing && !card.revealed
      ? `<button class="face" data-do="mark" data-card="${i}" aria-pressed="${card.marked}">${face}</button>
         ${guessing && card.marked ? `<button class="flip" data-do="reveal" data-card="${i}">${t('Aufdecken')}</button>` : ''}`
      : `<div class="face">${face}</div>`}</div>`;
  });
  const own = you.master && phase !== 'over' ? `own-${you.seats.length > 1 ? game.turn : you.seats[0]}` : '';
  return `<div class="cards ${own} ${choosing ? 'guessing' : ''} ${you.master || phase === 'over' ? 'keyed' : ''}">${cards.join('')}</div>`;
}

/** To keep a picture beyond the game. */
const downloadLink = ({ image, prompt }) => `<a class="download" href="/img/${image}" download="${fileName(prompt)}" aria-label="${t('Bild herunterladen')}" title="${t('Bild herunterladen')}">${DOWNLOAD_ICON}</a>`;

function below() {
  const { game, phase, players, you } = state;
  const people = !company() ? '' : (state.duo ? ['red'] : ['red', 'blue']).map((team) => `<div class="${team}"><h3>${state.duo ? t('Ihr') : t('Team {team}', { team: t(TEAM[team]) })}</h3><ul>${players
    .filter((p) => p.team === team || p.seats.includes(team)).sort((a, b) => b.seats.length - a.seats.length).concat(screens().slice(0, 1))
    .map((p) => person(p).replace('</li>', p.seats.length ? ` <small>${t('promptet')}</small></li>` : '</li>')).join('')}</ul></div>`).join('')
    + (state.visitors ? `<p class="visitors">${visitors()}</p>` : '');
  const past = phase === 'guess' ? game.history.slice(0, -1) : game.history; // the current one hangs in the frame
  const fans = (c) => (c.hearts ? `<span class="fans">${HEART} ${c.by.length ? c.by.map(esc).join(', ') : c.hearts}</span>` : '');
  const figure = (c, title, extra = '') => `
    <figure class="${c.team}">
      ${pic(c.image, t('Früherer Hinweis')).replace(/<\/div>$/, `${extra}</div>`)}
      <figcaption><b>${title}</b>
        ${chips(c.guesses ?? [])}
        ${c.prompt ? `<q>${esc(c.prompt)}</q>` : ''}${fans(c)}</figcaption>
    </figure>`;
  const gallery = past.map((c) => figure(c, clueTitle(c))).reverse().join('');
  // While playing, everyone else has just seen theirs among the past pictures.
  const favorites = phase === 'over' ? [...game.saved].sort((a, b) => b.hearts - a.hearts) : you.master ? game.saved : [];
  const saved = favorites.map((c) => {
    const shown = game.history.find((h) => h.image === c.image);
    return figure({ ...c, guesses: shown?.guesses }, shown ? clueTitle(shown) : phase === 'over' ? t('Nie gezeigt') : t('Noch nicht gezeigt'), phase === 'over' ? downloadLink(c) : '');
  }).join('');
  return `${saved ? `<h2>${phase === 'over' ? t('Eure Lieblingswerke') : t('Fürs Ende gemerkt')}</h2>${phase === 'over' ? `<p class="kept">${t('Bilder mit deinem Herz bleiben in deiner Galerie.')} ${galleryButton()}</p>` : ''}<div class="gallery">${saved}</div>` : ''}${gallery ? `<h2>${t('Bisherige Werke')}</h2><div class="gallery">${gallery}</div>` : ''}${people && `<div class="people">${people}</div>`}`;
}

// --- input ---

/** Separate from the form's HTML, so that choosing a number doesn't wipe the prompt. */
function showNumbers() {
  for (const button of document.querySelectorAll('[data-n]')) button.setAttribute('aria-pressed', button.dataset.n === String(number));
}

function showChosen() {
  const picks = [...document.querySelectorAll('[data-pick]')];
  const current = chosen ?? work?.clue?.ready ?? null;
  for (const pick of picks) pick.setAttribute('aria-pressed', Number(pick.dataset.pick) === current);
  const show = document.querySelector('[data-do=show]');
  if (show) show.disabled = picks.length > 0 && current === null;
}

const inviteLink = () => `${location.origin}/#${session.code}`;

async function copy(text) {
  try {
    await navigator.clipboard.writeText(text);
    return true;
  } catch {
    // Browsers offer the clipboard only over HTTPS, this old way also works without.
    const field = document.createElement('textarea');
    field.value = text;
    field.className = 'sr';
    // Inside an open dialog, because nothing outside of it can be selected.
    (document.querySelector('dialog[open]') ?? document.body).append(field);
    field.select();
    const copied = document.execCommand('copy');
    field.remove();
    return copied;
  }
}

function qrSvg(alt, margin) {
  const qr = qrcode(0, 'M');
  qr.addData(inviteLink());
  qr.make();
  return qr.createSvgTag({ cellSize: 8, margin, scalable: true, alt });
}

function showInvite() {
  const local = ['localhost', '127.0.0.1'].includes(location.hostname);
  $('#invite').innerHTML = `<div class="plaque">
    <h2>${t('Raum {code}', { code: session.code })}</h2>
    ${qrSvg(t('QR-Code zum Mitspielen'), 32)}
    <p class="link">${esc(inviteLink())}</p>
    ${local ? `<p class="hint">${t('Diese Adresse geht nur auf diesem Gerät. Öffne das Spiel über die IP-Adresse, um andere einzuladen.')}</p>` : ''}
    <button class="main" data-do="copy">${t('Link kopieren')}</button>
    <button data-do="close">${t('Schließen')}</button>
    ${onPhone() ? `<p class="hint">${t('Auch auf einem großen Bildschirm zeigen? Am Rechner den Code eingeben und „Mit Leinwand spielen“ wählen.')}</p>`
      : side === 'raten' ? '' : `<button data-do="guessers">${t('Leinwand öffnen')}</button>`}</div>`;
  $('#invite .link').style.setProperty('--length', inviteLink().length);
  $('#invite').showModal();
}

/** The name that a visitor has typed in the lobby. */
function rememberName() {
  const name = $('#name').value;
  localStorage.setItem(`name-${slot}`, name);
  return name;
}

const DO = {
  vote: ({ team }) => act('vote', { team }),
  alive: () => act('alive'),
  sit: ({ team, master }) => {
    if (visitor() && !$('#name')?.value.trim()) {
      toast(t('Bitte gib einen Namen ein.'));
      return $('#name')?.focus();
    }
    return act('sit', { team: team || null, master: Boolean(master), ...(visitor() ? { name: rememberName() } : {}) });
  },
  set: ({ key, value }) => act('set', { key, value: JSON.parse(value) }),
  start: () => act('start'),
  lobby: () => act('lobby'),
  mark: ({ card }) => act('mark', { card: Number(card) }),
  reveal: ({ card }) => act('reveal', { card: Number(card) }),
  pass: () => act('pass'),
  show: () => act('show', { picture: chosen ?? work.clue.ready ?? 0, team: work.team, number }),
  undecide: () => act('show', { picture: null, team: work.team }),
  choose: ({ pick }) => {
    chosen = Number(pick);
    showChosen();
    if (work.clue.ready !== null && !work.active) DO.show(); // already decided, so change that
  },
  reroll: () => act('reroll', { team: work.team }),
  save: async ({ image }) => {
    const mine = state.game.saved.find((s) => s.image === image)?.mine;
    await act('save', { image });
    if (mine) forget(image); // not before, or the next update would bring it back
  },
  gallery: openGallery,
  discard: ({ id }, button) => discard(id, button),
  zip: downloadGallery,
  number: ({ n }) => {
    number = Number(n);
    showNumbers();
  },
  join: goTo,
  watch: ({ code }) => enter(`/api/rooms/${code}/join`, { watch: true }),
  leave: () => leave(),
  forget: () => leave(),
  zoom: (_, button) => {
    $('#zoom img').src = button.querySelector('img').src;
    $('#zoom').showModal();
  },
  close: (_, button) => button.closest('dialog').close(),
  back: ({ code }) => (location.hash = code),
  invite: showInvite,
  local: () => startLocal(),
  desk: ({ code }) => startLocal(code),
  guessers: () => (onPhone() ? explainPhone() : openGuessers()),
  anyway: (_, button) => {
    button.closest('dialog').close();
    openGuessers();
  },
  online: (_, button) => {
    button.closest('dialog').close();
    wantsOnline = true;
    act('quit');
  },
  language: ({ code }) => {
    const name = $('#name').value; // may not be saved yet
    chooseLanguage(code);
    applyLanguage();
    render(state);
    $('#name').value = name;
  },
  sound: () => {
    toggleSound();
    render(state);
  },
  // Not confirm(), browsers may leave full screen for it.
  stop: () => (state.phase === 'over' ? act('lobby') : $('#stop').showModal()),
  stopped: (_, button) => {
    button.closest('dialog').close();
    act('lobby');
  },
  quit: () => act('quit'),
  fullscreen: () => (document.fullscreenElement ? document.exitFullscreen() : document.documentElement.requestFullscreen()),
  copy: async () => {
    const button = $('#invite [data-do=copy]');
    button.textContent = (await copy(inviteLink())) ? t('Kopiert') : t('Kopieren ging nicht');
  },
};

for (const type of ['pointerdown', 'keydown']) document.addEventListener(type, unlock);

// A Slopkünstler who is only thinking still moves something now and then. See Room.sleep.
let lastSign = 0;
function signOfLife() {
  if (!state?.you.master || !company() || !session) return;
  if (Date.now() - lastSign < (state.drowsy ? 1000 : 20_000)) return;
  lastSign = Date.now();
  post(`/api/rooms/${session.code}/act`, { token: session.token, type: 'alive' }).catch(() => {});
}
for (const type of ['pointerdown', 'pointermove', 'keydown', 'scroll']) document.addEventListener(type, signOfLife, { passive: true });

document.addEventListener('click', (event) => {
  if (event.target.matches('dialog')) return event.target.close(); // next to its content
  const button = event.target.closest('[data-do]');
  if (button && !button.disabled) DO[button.dataset.do](button.dataset, button);
});

document.addEventListener('submit', (event) => {
  event.preventDefault();
  const form = event.target.dataset.form;
  if (form === 'prompt' && number === null) toast(t('Wähle noch die Anzahl der Wörter.'));
  else if (form === 'prompt') act('prompt', { prompt: $('#prompt').value, number, team: work.team });
  else if (form === 'join') enter(`/api/rooms/${roomInUrl()}/join`, { name: $('#name').value });
  else if ($('#code').value) goTo();
  else enter('/api/rooms', { name: $('#name').value });
});

document.addEventListener('input', (event) => {
  if (event.target.id === 'prompt') draft = event.target.value;
});

document.addEventListener('keydown', (event) => {
  if (event.target.id === 'prompt' && event.key === 'Enter' && !event.shiftKey) {
    event.preventDefault();
    event.target.form.requestSubmit();
  }
});

function open() {
  const local = /^#local-([A-Z]{4})-(kunst|raten)$/.exec(location.hash);
  const token = local && localTokens(local[1])[local[2]];
  side = token ? local[2] : null;
  if (side) return connect(local[1], token);
  const code = roomInUrl();
  const own = code && localStorage.getItem(tokenKey(code));
  if (own) connect(code, own);
  else {
    render();
    askStudio();
    if (code) lookInto(code);
  }
}

// The other window on this computer changes along.
addEventListener('storage', (event) => {
  if (event.key !== 'language') return;
  loadLanguage();
  applyLanguage();
  render(state);
});

addEventListener('hashchange', () => {
  stream?.close();
  stream = state = session = null;
  open();
});
loadLanguage();
applyLanguage();
watchGallery(() => render(state));
open();
