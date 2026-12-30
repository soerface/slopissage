import { openLab } from './lab.js';
import qrcode from './vendor/qrcode.mjs';

const $ = (selector) => document.querySelector(selector);
const esc = (s) => String(s).replace(/[&<>"']/g, (c) => `&#${c.charCodeAt(0)};`);
const TEAM = { red: 'Rot', blue: 'Blau' };
const NUMBERS = [1, 2, 3, 4, 5, 6, 7, 8, 9];
const plural = (n, one, many) => `${n} ${n === 1 ? one : many}`;

// ?p=2 gives a tab its own player, to try the game alone in several tabs.
const slot = new URLSearchParams(location.search).get('p') ?? '';
const lastRoom = `room-${slot}`;
const tokenKey = (code) => `token-${code}-${slot}`;
const roomInUrl = () => (/^#([A-Za-z]{4})$/.exec(location.hash)?.[1] ?? '').toUpperCase();

let state = null;
let session = null; // { code, token }
let stream = null;
let number = null; // chosen anew for every prompt
let busy = false;

// --- talking to the server ---

async function post(path, body) {
  let res;
  try {
    res = await fetch(path, { method: 'POST', body: JSON.stringify(body) });
  } catch {
    throw new Error('Keine Verbindung zum Server.');
  }
  const data = await res.json().catch(() => ({ error: 'Der Server antwortet nicht richtig.' }));
  if (!res.ok) throw Object.assign(new Error(data.error), { status: res.status });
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

function connect(code, token) {
  session = { code, token };
  stream?.close();
  stream = new EventSource(`/api/rooms/${code}/events?token=${encodeURIComponent(token)}`);
  stream.addEventListener('state', (event) => {
    document.body.classList.remove('offline');
    const before = state;
    state = JSON.parse(event.data);
    render(before);
    followTurn();
  });
  stream.addEventListener('problem', (event) => toast(JSON.parse(event.data)));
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
      localStorage.removeItem(tokenKey(code));
      if (localStorage.getItem(lastRoom) === code) localStorage.removeItem(lastRoom);
      leave();
      return toast('Diesen Raum gibt es nicht mehr.');
    }
    return setTimeout(reconnect, 3000, failed);
  }
  if (stream === failed) connect(code, token);
}

function leave() {
  stream?.close();
  stream = state = session = puppets = null;
  document.body.classList.remove('offline');
  history.replaceState(null, '', location.pathname + location.search);
  render();
}

async function enter(create) {
  const name = $('#name').value;
  const code = create ? '' : ($('#code')?.value ?? roomInUrl()).trim().toUpperCase();
  if (!create && !/^[A-Z]{4}$/.test(code)) return toast('Der Raumcode hat vier Buchstaben.');
  try {
    const joined = await post(create ? '/api/rooms' : `/api/rooms/${code}/join`, { name });
    localStorage.setItem(`name-${slot}`, name);
    localStorage.setItem(tokenKey(joined.code), joined.token);
    localStorage.setItem(lastRoom, joined.code);
    history.replaceState(null, '', `${location.pathname}${location.search}#${joined.code}`);
    connect(joined.code, joined.token);
  } catch (error) {
    toast(error.message);
  }
}

// --- debug mode: open /#debug to play all roles of a running game in one tab ---

const PUPPETS = [
  ['Rot promptet', 'red', true], ['Rot rät', 'red', false],
  ['Blau promptet', 'blue', true], ['Blau rät', 'blue', false],
  ['Zuschauer', null, false],
];
let puppets = null; // their tokens, in the order of PUPPETS
let follow = true; // always show whoever has to act

async function startDebug() {
  try {
    const { code, token } = await post('/api/rooms', { name: 'Debug' });
    puppets = [];
    for (const [name, team, master] of PUPPETS) {
      const joined = await post(`/api/rooms/${code}/join`, { name, puppet: true });
      puppets.push(joined.token);
      await post(`/api/rooms/${code}/act`, { token: joined.token, type: 'sit', team, master });
    }
    await post(`/api/rooms/${code}/act`, { token, type: 'start' });
    localStorage.setItem(`debug-${code}`, JSON.stringify(puppets));
    history.replaceState(null, '', `${location.pathname}${location.search}#debug-${code}`);
    connect(code, puppets[0]);
  } catch (error) {
    toast(error.message);
  }
}

function followTurn() {
  if (!puppets || !follow || !['clue', 'review', 'guess'].includes(state.phase)) return;
  const next = puppets[PUPPETS.findIndex(([, team, master]) => team === state.game.turn && master === (state.phase !== 'guess'))];
  if (next !== session.token) connect(session.code, next);
}

function debugBar() {
  const buttons = PUPPETS.map(([name], i) => `<button data-do="puppet" data-index="${i}" aria-pressed="${puppets[i] === session?.token}">${name}</button>`);
  return `${buttons.join('')}<button data-do="follow" aria-pressed="${follow}">Automatisch wechseln</button><button data-do="debug">Neues Spiel</button><button class="main" data-do="lab">Bildlabor</button>`;
}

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
  element.innerHTML = html;
  element.lastHtml = html;
}

function render(before) {
  const screen = !state ? 'home' : state.phase === 'lobby' ? 'lobby' : 'play';
  document.body.dataset.screen = screen;
  document.body.dataset.turn = (state?.phase === 'over' ? state.game.winner : state?.game?.turn) ?? '';
  document.body.classList.toggle('debugging', Boolean(puppets));
  put('#debug', puppets ? debugBar() : '');
  if (!['clue', 'painting', 'review'].includes(state?.phase)) number = null;
  put('#top', state ? topBar() : '');
  if (screen === 'home') put('#main', home());
  if (screen === 'lobby') put('#main', lobby());
  if (screen === 'play') {
    put('#main', '<section id="stage"></section><section id="board"></section><section id="below"></section>');
    put('#stage', stage());
    showNumbers();
    put('#board', board(before));
    put('#below', below());
  }
}

function topBar() {
  const { game, code, you } = state;
  const role = !you.team ? 'schaut zu' : you.master ? `Spielleitung ${TEAM[you.team]}` : `Team ${TEAM[you.team]}`;
  return `
    <header>
      <button class="code" data-do="invite" title="Andere einladen"><small>Raum</small> ${code}</button>
      ${game ? `<div class="score">
        <span class="red">${game.left.red}<small> Rot</small></span>
        <span class="blue">${game.left.blue}<small> Blau</small></span>
      </div>` : ''}
      <div class="me">${esc(you.name)}<small class="${you.team ?? ''}">${role}</small></div>
      <button class="quiet" data-do="leave">Verlassen</button>
    </header>
    <p class="lost">Verbindung unterbrochen, ich versuche es weiter.</p>`;
}

function home() {
  const invited = roomInUrl();
  const last = localStorage.getItem(lastRoom);
  const name = esc(localStorage.getItem(`name-${slot}`) ?? '');
  return `
    <div class="home">
      <div class="frame"><div class="title"><h1>Slopissage</h1><p>Shitty Pictures</p></div></div>
      ${last && !invited ? `<button class="main" data-do="back" data-code="${last}">Zurück in Raum ${last}</button>` : ''}
      <form class="plaque" data-form="${invited ? 'join' : 'create'}">
        <label>Dein Name <input id="name" maxlength="20" autocomplete="nickname" value="${name}" required></label>
        ${invited
          ? `<button class="main">Raum ${invited} betreten</button>
             <button type="button" class="quiet" data-do="forget">Lieber einen anderen Raum</button>`
          : `<button class="main">Neuen Raum öffnen</button>
             <div class="or">oder mitspielen</div>
             <div class="row"><input id="code" maxlength="4" placeholder="Code" aria-label="Raumcode" autocomplete="off" autocapitalize="characters">
             <button type="button" data-do="join">Beitreten</button></div>`}
      </form>
      <p class="how">Die Spielleitung gibt kein Wort als Hinweis, sondern füttert eine schlechte Bild-KI mit einem Prompt.
        Das Team sieht nur das Bild und die Anzahl. Viel Glück.</p>
    </div>`;
}

function person(p) {
  return `<li class="${p.online ? '' : 'away'}">${esc(p.name)}${p.id === state.you.id ? ' <small>(du)</small>' : ''}${p.online ? '' : ' <small>(weg)</small>'}</li>`;
}

function teamPanel(team) {
  const { players, you } = state;
  const master = players.find((p) => p.team === team && p.master);
  const guessers = players.filter((p) => p.team === team && !p.master);
  const here = you.team === team;
  return `
    <section class="team ${team}">
      <h2>Team ${TEAM[team]}</h2>
      <h3>Spielleitung</h3>
      <ul>${master ? person(master) : '<li class="empty">noch frei</li>'}</ul>
      ${(!master || !master.online) && !(here && you.master) ? `<button data-do="sit" data-team="${team}" data-master="1">Ich prompte</button>` : ''}
      <h3>Rät mit</h3>
      <ul>${guessers.map(person).join('') || '<li class="empty">noch niemand</li>'}</ul>
      ${here && !you.master ? '' : `<button data-do="sit" data-team="${team}">Ich rate</button>`}
    </section>`;
}

function choice(key, label, options) {
  return `<fieldset><legend>${label}</legend><div class="choice">${options
    .map(([value, text]) => `<button data-do="set" data-key="${key}" data-value='${JSON.stringify(value)}' aria-pressed="${state.settings[key] === value}">${text}</button>`)
    .join('')}</div></fieldset>`;
}

function lobby() {
  const watching = state.players.filter((p) => !p.team);
  return `
    <div class="lobby">
      <div class="teams">${teamPanel('red')}${teamPanel('blue')}</div>
      ${watching.length ? `<div class="watching"><h3>Noch ohne Team</h3><ul>${watching.map(person).join('')}</ul></div>` : ''}
      <div class="plaque settings">
        ${choice('openWords', 'Offene Wörter im Prompt', [[true, 'Erlaubt'], [false, 'Verboten']])}
        ${choice('shit', 'Bildqualität', [['ok', 'Mies'], ['shitty', 'Shitty'], ['worst', 'Unterirdisch']])}
        ${choice('rerolls', 'Neue Versuche pro Bild', [[0, 'Keine'], [1, '1'], [3, '3']])}
        ${choice('lang', 'Wörter', [['de', 'Deutsch'], ['en', 'Englisch']])}
      </div>
      <div class="go">
        <button class="main" data-do="start" ${state.missing ? 'disabled' : ''}>Spiel starten</button>
        <p>${state.missing ?? 'Alle da, es kann losgehen.'}</p>
        <button data-do="invite">Andere einladen</button>
      </div>
    </div>`;
}

function picture(clue) {
  return `<div class="frame"><button class="art" data-do="zoom" aria-label="Bild vergrößern"><img src="/img/${clue.image}" alt="Der gemalte Hinweis"></button></div>`;
}

function promptForm(clue) {
  return `
    <form class="plaque prompt" data-form="prompt">
      <label for="prompt">Was soll die KI malen?</label>
      <textarea id="prompt" maxlength="300" rows="3" placeholder="a grumpy cat riding a toaster through space" required>${esc(clue?.prompt ?? '')}</textarea>
      <p class="hint">Englisch versteht sie besser.${state.settings.openWords ? '' : ' Offene Wörter vom Tisch sind verboten.'}</p>
      <span id="numlabel">Wie viele Wörter meinst du?</span>
      <div class="numbers" role="group" aria-labelledby="numlabel">${NUMBERS
        .map((n) => `<button type="button" data-do="number" data-n="${n}">${n}</button>`).join('')}</div>
      <button class="main">Malen lassen</button>
    </form>`;
}

const empty = (title, text) => `<div class="frame"><div class="blank"><strong>${title}</strong><span>${text}</span></div></div>`;

function stage() {
  const { game, phase, you, players } = state;
  const { clue } = game;
  const team = TEAM[game.turn];
  const myTurn = you.team === game.turn;
  const master = players.find((p) => p.team === game.turn && p.master);
  const masterName = esc(master?.name ?? 'Die Spielleitung');
  const takeOver = !you.master && you.team !== (game.turn === 'red' ? 'blue' : 'red') && (!master || !master.online)
    ? `<div class="plaque"><p>${masterName} ist gerade weg.</p><button data-do="sit" data-team="${game.turn}" data-master="1">Spielleitung übernehmen</button></div>` : '';

  if (phase === 'over') {
    const why = game.reason === 'black' ? `Team ${TEAM[game.winner === 'red' ? 'blue' : 'red']} hat die schwarze Karte erwischt.` : 'Alle Wörter gefunden.';
    return `${clue?.image ? picture(clue) : ''}
      <div class="plaque result ${game.winner}"><h2>Team ${TEAM[game.winner]} gewinnt</h2><p>${why}</p>
      ${you.team ? '<button class="main" data-do="lobby">Neue Runde</button>' : ''}</div>`;
  }
  if (phase === 'clue') {
    if (myTurn && you.master) return promptForm(clue);
    return empty(`Team ${team} ist dran`, `${masterName} denkt sich einen Prompt aus.`) + takeOver;
  }
  if (phase === 'painting') {
    return `<div class="frame"><div class="blank painting"><i></i><strong>Die KI malt</strong><span>Erwartet nicht zu viel.</span></div></div>`;
  }
  if (phase === 'review') {
    if (!(myTurn && you.master)) return empty('Bild ist fertig', `${masterName} überlegt noch, ob man das zeigen kann.`) + takeOver;
    return `${picture(clue)}
      <div class="plaque"><p class="count"><b>${clue.number}</b> ${clue.number === 1 ? 'Wort' : 'Wörter'}</p>
        <button class="main" data-do="show">So zeigen</button>
        <button data-do="reroll">Neuer Versuch (noch ${clue.rerollsLeft})</button></div>`;
  }
  const guessing = myTurn && !you.master;
  const left = `noch ${plural(clue.guessesLeft, 'Versuch', 'Versuche')}`;
  const task = guessing ? 'Tippt Karten an und deckt sie dann auf.' : `Team ${team} rät.`;
  return `${picture(clue)}
    <div class="plaque">
      <p class="count"><b>${clue.number}</b> ${clue.number === 1 ? 'Wort' : 'Wörter'} <small>${left}</small></p>
      <p>${task}</p>
      ${clue.prompt ? `<p class="hint">Dein Prompt: ${esc(clue.prompt)}</p>` : ''}
      ${guessing ? `<button data-do="pass" ${clue.guessed ? '' : 'disabled'}>Zug beenden</button>` : ''}
    </div>`;
}

function board(before) {
  const { game, phase, you } = state;
  const guessing = phase === 'guess' && you.team === game.turn && !you.master;
  const cards = game.cards.map((card, i) => {
    const fresh = card.revealed && before?.game && before.game.cards[i].word === card.word && !before.game.cards[i].revealed;
    const classes = ['card', card.kind ?? '', card.revealed ? 'revealed' : '', fresh ? 'fresh' : '', card.marked ? 'marked' : ''];
    const size = card.word.length > 10 ? 'long' : card.word.length > 7 ? 'medium' : '';
    const marks = card.marks.length ? `<span class="marks">${card.marks.map(esc).join(', ')}</span>` : '';
    const label = `<span class="word ${size}">${esc(card.word)}</span>`;
    const kind = { red: 'rot', blue: 'blau', neutral: 'neutral', black: 'schwarze Karte' }[card.kind];
    const face = `${label}${marks}${kind ? `<span class="sr">, ${kind}${card.revealed ? ', aufgedeckt' : ''}</span>` : ''}`;
    return `<div class="${classes.join(' ').replace(/ +/g, ' ').trim()}">${guessing && !card.revealed
      ? `<button class="face" data-do="mark" data-card="${i}" aria-pressed="${card.marked}">${face}</button>
         ${card.marked ? `<button class="flip" data-do="reveal" data-card="${i}">Aufdecken</button>` : ''}`
      : `<div class="face">${face}</div>`}</div>`;
  });
  return `<div class="cards ${guessing ? 'guessing' : ''} ${you.master || phase === 'over' ? 'keyed' : ''}">${cards.join('')}</div>`;
}

function below() {
  const { game, phase, players, you } = state;
  const people = ['red', 'blue'].map((team) => `<div class="${team}"><h3>Team ${TEAM[team]}</h3><ul>${players
    .filter((p) => p.team === team).sort((a, b) => b.master - a.master)
    .map((p) => person(p).replace('</li>', p.master ? ' <small>promptet</small></li>' : '</li>')).join('')}</ul>
    ${you.team || you.master ? '' : `<button data-do="sit" data-team="${team}">Hier mitraten</button>`}</div>`).join('');
  const past = phase === 'guess' ? game.history.slice(0, -1) : game.history; // the current one hangs in the frame
  const gallery = past.map((c) => `
    <figure class="${c.team}">
      <button class="art" data-do="zoom" aria-label="Bild vergrößern"><img src="/img/${c.image}" alt="Hinweis von Team ${TEAM[c.team]}"></button>
      <figcaption><b>${TEAM[c.team]}, ${c.number}</b>
        ${c.guesses.map((g) => `<span class="chip ${g.kind}">${esc(g.word)}</span>`).join('')}
        ${c.prompt ? `<q>${esc(c.prompt)}</q>` : ''}</figcaption>
    </figure>`).reverse().join('');
  return `${gallery ? `<h2>Bisherige Werke</h2><div class="gallery">${gallery}</div>` : ''}<div class="people">${people}</div>`;
}

// --- input ---

/** Separate from the form's HTML, so that choosing a number doesn't wipe the prompt. */
function showNumbers() {
  for (const button of document.querySelectorAll('[data-n]')) button.setAttribute('aria-pressed', button.dataset.n === String(number));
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

function showInvite() {
  const qr = qrcode(0, 'M');
  qr.addData(inviteLink());
  qr.make();
  const local = ['localhost', '127.0.0.1'].includes(location.hostname);
  $('#invite').innerHTML = `<div class="plaque">
    <h2>Raum ${session.code}</h2>
    ${qr.createSvgTag({ cellSize: 8, margin: 32, scalable: true, alt: 'QR-Code zum Mitspielen' })}
    <p class="link">${esc(inviteLink())}</p>
    ${local ? '<p class="hint">Diese Adresse geht nur auf diesem Gerät. Öffne das Spiel über die IP-Adresse, um andere einzuladen.</p>' : ''}
    <button class="main" data-do="copy">Link kopieren</button>
    <button data-do="close">Schließen</button></div>`;
  $('#invite').showModal();
}

const DO = {
  sit: ({ team, master }) => act('sit', { team, master: Boolean(master) }),
  set: ({ key, value }) => act('set', { key, value: JSON.parse(value) }),
  start: () => act('start'),
  lobby: () => act('lobby'),
  mark: ({ card }) => act('mark', { card: Number(card) }),
  reveal: ({ card }) => act('reveal', { card: Number(card) }),
  pass: () => act('pass'),
  show: () => act('show'),
  reroll: () => act('reroll'),
  number: ({ n }) => {
    number = Number(n);
    showNumbers();
  },
  join: () => enter(false),
  leave: () => leave(),
  forget: () => leave(),
  zoom: (_, button) => {
    $('#zoom img').src = button.querySelector('img').src;
    $('#zoom').showModal();
  },
  close: (_, button) => button.closest('dialog').close(),
  back: ({ code }) => (location.hash = code),
  invite: showInvite,
  puppet: ({ index }) => {
    follow = false;
    connect(session.code, puppets[index]);
  },
  follow: () => {
    follow = !follow;
    render(state);
    followTurn();
  },
  debug: startDebug,
  lab: () => openLab((path, body) => post(`/api/rooms/${session.code}/${path}`, { ...body, token: session.token }), copy),
  copy: async () => {
    const button = $('#invite [data-do=copy]');
    button.textContent = (await copy(inviteLink())) ? 'Kopiert' : 'Kopieren ging nicht';
  },
};

document.addEventListener('click', (event) => {
  if (event.target.matches('dialog')) return event.target.close(); // next to its content
  const button = event.target.closest('[data-do]');
  if (button && !button.disabled) DO[button.dataset.do](button.dataset, button);
});

document.addEventListener('submit', (event) => {
  event.preventDefault();
  const form = event.target.dataset.form;
  if (form === 'prompt' && number === null) toast('Wähle noch die Anzahl der Wörter.');
  else if (form === 'prompt') act('prompt', { prompt: $('#prompt').value, number });
  else enter(form === 'create' && !$('#code')?.value);
});

document.addEventListener('keydown', (event) => {
  if (event.target.id === 'prompt' && event.key === 'Enter' && !event.shiftKey) {
    event.preventDefault();
    event.target.form.requestSubmit();
  }
});

function open() {
  if (location.hash === '#debug') return startDebug();
  const debug = /^#debug-([A-Z]{4})$/.exec(location.hash)?.[1];
  puppets = debug ? JSON.parse(localStorage.getItem(`debug-${debug}`)) : null;
  if (puppets) return connect(debug, puppets[0]);
  const code = roomInUrl();
  const token = code && localStorage.getItem(tokenKey(code));
  if (token) connect(code, token);
  else render();
}

addEventListener('hashchange', () => {
  stream?.close();
  stream = state = session = null;
  open();
});
open();
