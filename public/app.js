const $ = (selector) => document.querySelector(selector);
const esc = (s) => String(s).replace(/[&<>"']/g, (c) => `&#${c.charCodeAt(0)};`);
const TEAM = { red: 'Rot', blue: 'Blau' };
const NUMBERS = [0, 1, 2, 3, 4, 5, 6, 7, 8, 9, 'inf'];
const showNumber = (n) => (n === 'inf' ? '∞' : n);
const plural = (n, one, many) => `${n} ${n === 1 ? one : many}`;

// ?p=2 gives a tab its own player, to try the game alone in several tabs.
const slot = new URLSearchParams(location.search).get('p') ?? '';
const tokenKey = (code) => `token-${code}-${slot}`;
const roomInUrl = () => (/^#([A-Za-z]{4})$/.exec(location.hash)?.[1] ?? '').toUpperCase();

let state = null;
let session = null; // { code, token }
let stream = null;
let number = 2;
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
      leave();
      return toast('Diesen Raum gibt es nicht mehr.');
    }
    return setTimeout(reconnect, 3000, failed);
  }
  if (stream === failed) connect(code, token);
}

function leave() {
  stream?.close();
  stream = state = session = null;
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
    history.replaceState(null, '', `${location.pathname}${location.search}#${joined.code}`);
    connect(joined.code, joined.token);
  } catch (error) {
    toast(error.message);
  }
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
  put('#top', state ? topBar() : '');
  if (screen === 'home') put('#main', home());
  if (screen === 'lobby') put('#main', lobby());
  if (screen === 'play') {
    put('#main', '<section id="stage"></section><section id="board"></section><section id="below"></section>');
    put('#stage', stage());
    put('#board', board(before));
    put('#below', below());
  }
}

function topBar() {
  const { game, code, you } = state;
  const role = !you.team ? 'schaut zu' : you.master ? `Spielleitung ${TEAM[you.team]}` : `Team ${TEAM[you.team]}`;
  return `
    <header>
      <button class="code" data-do="copy" title="Einladungslink kopieren"><small>Raum</small> ${code}</button>
      ${game ? `<div class="score">
        <span class="red">${game.left.red}<small> Rot</small></span>
        <span class="blue">${game.left.blue}<small> Blau</small></span>
      </div>` : ''}
      <div class="me">${esc(you.name)}<small class="${you.team ?? ''}">${role}</small></div>
      ${game ? '<button class="quiet" data-do="lobby">Zur Lobby</button>' : '<button class="quiet" data-do="leave">Verlassen</button>'}
    </header>
    <p class="lost">Verbindung unterbrochen, ich versuche es weiter.</p>`;
}

function home() {
  const invited = roomInUrl();
  const name = esc(localStorage.getItem(`name-${slot}`) ?? '');
  return `
    <div class="home">
      <div class="frame"><div class="title"><h1>Slopissage</h1><p>Shitty Pictures</p></div></div>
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
        ${choice('shit', 'Bildqualität', [['ok', 'Mies'], ['shitty', 'Shitty'], ['worst', 'Unterirdisch']])}
        ${choice('rerolls', 'Neue Versuche pro Bild', [[0, 'Keine'], [1, '1'], [3, '3']])}
        ${choice('lang', 'Wörter', [['de', 'Deutsch'], ['en', 'Englisch']])}
      </div>
      <div class="go">
        <button class="main" data-do="start" ${state.missing ? 'disabled' : ''}>Spiel starten</button>
        <p>${state.missing ?? 'Alle da, es kann losgehen.'}</p>
        <button data-do="copy">Einladungslink kopieren</button>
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
      <p class="hint">Englisch versteht sie besser. Offene Wörter vom Tisch sind verboten.</p>
      <div class="row">
        <span id="numlabel">Anzahl Wörter</span>
        <div class="stepper" role="group" aria-labelledby="numlabel">
          <button type="button" data-do="less" aria-label="weniger">−</button>
          <output id="number">${showNumber(number)}</output>
          <button type="button" data-do="more" aria-label="mehr">+</button>
        </div>
      </div>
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
      <button class="main" data-do="lobby">Neue Runde</button></div>`;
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
      <div class="plaque"><p class="count"><b>${showNumber(clue.number)}</b> ${clue.number === 1 ? 'Wort' : 'Wörter'}</p>
        <button class="main" data-do="show">So zeigen</button>
        <button data-do="reroll">Neuer Versuch (noch ${clue.rerollsLeft})</button></div>`;
  }
  const guessing = myTurn && !you.master;
  const left = clue.guessesLeft === null ? 'beliebig viele Versuche' : `noch ${plural(clue.guessesLeft, 'Versuch', 'Versuche')}`;
  const task = guessing ? 'Tippt Karten an und deckt sie dann auf.' : `Team ${team} rät.`;
  return `${picture(clue)}
    <div class="plaque">
      <p class="count"><b>${showNumber(clue.number)}</b> ${clue.number === 1 ? 'Wort' : 'Wörter'} <small>${left}</small></p>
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
      <figcaption><b>${TEAM[c.team]}, ${showNumber(c.number)}</b>
        ${c.guesses.map((g) => `<span class="chip ${g.kind}">${esc(g.word)}</span>`).join('')}
        ${c.prompt ? `<q>${esc(c.prompt)}</q>` : ''}</figcaption>
    </figure>`).reverse().join('');
  return `${gallery ? `<h2>Bisherige Werke</h2><div class="gallery">${gallery}</div>` : ''}<div class="people">${people}</div>`;
}

// --- input ---

const step = (by) => {
  number = NUMBERS[Math.min(NUMBERS.length - 1, Math.max(0, NUMBERS.indexOf(number) + by))];
  $('#number').textContent = showNumber(number);
};

const DO = {
  sit: ({ team, master }) => act('sit', { team, master: Boolean(master) }),
  set: ({ key, value }) => act('set', { key, value: JSON.parse(value) }),
  start: () => act('start'),
  lobby: () => (state.phase === 'over' || confirm('Das laufende Spiel für alle abbrechen?')) && act('lobby'),
  mark: ({ card }) => act('mark', { card: Number(card) }),
  reveal: ({ card }) => act('reveal', { card: Number(card) }),
  pass: () => act('pass'),
  show: () => act('show'),
  reroll: () => act('reroll'),
  less: () => step(-1),
  more: () => step(1),
  join: () => enter(false),
  leave: () => leave(),
  forget: () => leave(),
  zoom: (_, button) => {
    $('#zoom img').src = button.querySelector('img').src;
    $('#zoom').showModal();
  },
  unzoom: () => $('#zoom').close(),
  copy: async () => {
    const link = `${location.origin}/#${session.code}`;
    try {
      await navigator.clipboard.writeText(link);
      toast('Einladungslink kopiert.');
    } catch {
      prompt('Einladungslink:', link); // no clipboard over plain HTTP
    }
  },
};

document.addEventListener('click', (event) => {
  const button = event.target.closest('[data-do]');
  if (button && !button.disabled) DO[button.dataset.do](button.dataset, button);
});

document.addEventListener('submit', (event) => {
  event.preventDefault();
  const form = event.target.dataset.form;
  if (form === 'prompt') act('prompt', { prompt: $('#prompt').value, number });
  else enter(form === 'create' && !$('#code')?.value);
});

document.addEventListener('keydown', (event) => {
  if (event.target.id === 'prompt' && event.key === 'Enter' && !event.shiftKey) {
    event.preventDefault();
    event.target.form.requestSubmit();
  }
});

function open() {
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
