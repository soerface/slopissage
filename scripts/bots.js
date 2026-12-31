// Fills the free seats of a room with bots, to try the game alone:
//   node scripts/bots.js ABCD [http://localhost:8765]
// They prompt nonsense and guess at random.
const [code, base = 'http://localhost:8765'] = process.argv.slice(2);
if (!code) {
  console.error('usage: node scripts/bots.js ROOM [URL]');
  process.exit(1);
}

const PROMPTS = [
  'a sad potato giving a speech to an audience of spoons',
  'two pigeons getting married in a bathtub',
  'a very long horse stuck in an elevator',
  'grandpa fighting a lobster on the moon',
  'a haunted sandwich at the dentist',
  'a wizard who is bad at parking',
  'an angry snowman selling used cars',
  'a business meeting of confused geese',
];
const DELAY = Number(process.env.DELAY ?? 2000);
const pick = (list) => list[Math.floor(Math.random() * list.length)];

async function post(path, body) {
  const res = await fetch(base + path, { method: 'POST', body: JSON.stringify(body) });
  const data = await res.json();
  if (!res.ok) throw new Error(data.error);
  return data;
}

async function bot(name) {
  const { token } = await post(`/api/rooms/${code}/join`, { name });
  const act = (type, args) =>
    post(`/api/rooms/${code}/act`, { token, type, ...args }).catch((e) => {
      console.log(`${name}: ${e.message}`);
      if (type === 'prompt') timer ??= setTimeout(move, DELAY); // a forbidden word, try another prompt
    });
  let latest;
  let timer;

  const move = () => {
    timer = null;
    const { phase, game, you } = latest;
    if (!game || you.team !== game.turn) return;
    if (you.master && phase === 'clue') act('prompt', { prompt: pick(PROMPTS), number: 1 + Math.floor(Math.random() * 3) });
    if (you.master && phase === 'review') act('show', { picture: 0 });
    if (!you.master && phase === 'guess') {
      if (game.clue.guessed && Math.random() < 0.3) return act('pass');
      const open = game.cards.map((c, i) => (c.revealed ? -1 : i)).filter((i) => i >= 0);
      act('reveal', { card: pick(open) });
    }
  };

  const listen = async () => {
    const res = await fetch(`${base}/api/rooms/${code}/events?token=${token}`);
    let buffer = '';
    for await (const chunk of res.body.pipeThrough(new TextDecoderStream())) {
      buffer += chunk;
      const events = buffer.split('\n\n');
      buffer = events.pop();
      for (const event of events) {
        const [type, data] = event.split('\n');
        if (type === 'event: problem') timer ??= setTimeout(move, DELAY * 5);
        if (type !== 'event: state') continue;
        latest = JSON.parse(data.slice(6));
        timer ??= setTimeout(move, DELAY);
      }
    }
    console.log(`${name}: disconnected`);
  };
  listen().catch((e) => console.log(`${name}: ${e.message}`));
  while (!latest) await new Promise((resolve) => setTimeout(resolve, 50));
  return { act, state: () => latest };
}

const names = ['Bot Beuys', 'Bot Ross', 'Bot Ticelli', 'Bot Ero'];
let duo = false;
for (const team of ['red', 'blue']) {
  for (const master of [true, false]) {
    const name = names.shift();
    if (team === 'blue' && duo) continue;
    const { act, state } = await bot(name);
    duo = state().settings.mode === 'duo';
    if (team === 'blue' && duo) continue;
    const taken = state().players.some((p) => p.team === team && p.master === master);
    if (taken) continue; // stays to watch
    await act('sit', { team, master });
    console.log(`${name}: ${team}, ${master ? 'prompts' : 'guesses'}`);
  }
}
