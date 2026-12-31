// The real server, stopped and started again in the middle of a game.
import test from 'node:test';
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { mkdtempSync, readdirSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { setTimeout as sleep } from 'node:timers/promises';
import { fileURLToPath } from 'node:url';
import { noise } from '../painter/worker.js';

const root = new URL('..', import.meta.url);

async function serve(dir, port) {
  const server = spawn(process.execPath, ['server.js'], {
    cwd: root, env: { ...process.env, PORT: port, HOST: '127.0.0.1', DATA_DIR: dir, PAINTER_TOKEN: 'secret' }, stdio: ['ignore', 'pipe', 'pipe'],
  });
  server.output = '';
  for (const out of [server.stdout, server.stderr]) out.on('data', (text) => (server.output += text));
  const base = `http://127.0.0.1:${port}`;
  for (let i = 0; i < 100 && !(await fetch(base).catch(() => null)); i++) await sleep(50);
  const post = async (path, body) => (await fetch(base + path, { method: 'POST', body: JSON.stringify(body) })).json();
  const headers = { authorization: 'Bearer secret' };
  return {
    server, base, post,
    stop: (signal) => new Promise((resolve) => {
      server.on('exit', resolve);
      server.kill(signal);
    }),
    order: async () => (await fetch(`${base}/api/painter/next`, { headers })).json(),
    deliver: (job) => fetch(`${base}/api/painter/jobs/${job.id}`, { method: 'POST', headers: { ...headers, 'content-type': 'image/png' }, body: noise(8) }),
    async view(code, token) {
      const res = await fetch(`${base}/api/rooms/${code}/events?token=${token}`);
      if (!res.ok) return res.status;
      let text = '';
      for await (const chunk of res.body.pipeThrough(new TextDecoderStream())) {
        text += chunk;
        if (text.includes('\n\n')) break;
      }
      return JSON.parse(text.split('\n')[1].slice(6));
    },
  };
}

for (const signal of ['SIGTERM', 'SIGKILL']) {
  test(`a game goes on after ${signal}`, { timeout: 30_000 }, async () => {
    const dir = mkdtempSync(join(tmpdir(), 'slopissage-'));
    const port = 20_000 + Math.floor(Math.random() * 20_000);
    let s = await serve(dir, port);
    try {
      const { code, artists, guessers } = await s.post('/api/rooms', { local: true });
      const act = (body) => s.post(`/api/rooms/${code}/act`, { token: artists, ...body });
      await act({ type: 'set', key: 'pictures', value: 2 });
      await act({ type: 'start' });
      const first = s.order();
      await sleep(100); // the studio opens when a painter asks
      await act({ type: 'prompt', prompt: 'a snail', number: 2 });
      await s.deliver(await first);
      const lost = await s.order(); // the painter is at work on the second one
      const before = await s.view(code, artists);
      assert.equal(before.game.clue.images.length, 1);
      const quiet = await s.post('/api/rooms', { name: 'Anna' }); // nobody is connected yet
      if (signal === 'SIGKILL') await sleep(1300); // saved every second

      await s.stop(signal);
      writeFileSync(join(dir, 'images', 'ZZZZ.orphan.png'), 'x');
      writeFileSync(join(dir, 'rooms', 'QQQQ.json'), '{"format":1,"broken');
      s = await serve(dir, port);
      assert.match(s.server.output, /2 rooms restored/);
      assert.equal((await s.view(quiet.code, quiet.token)).you.name, 'Anna');
      assert.match(s.server.output, /QQQQ can't be restored/);

      const again = await s.order();
      assert.equal(again.prompt, 'a snail');
      assert.deepEqual(await (await s.deliver(lost)).json(), { wanted: false });
      await s.deliver(again);
      await sleep(100);
      const after = await s.view(code, artists);
      assert.equal(after.phase, 'review');
      assert.deepEqual(after.game.cards, before.game.cards);
      assert.equal(after.version, before.version);
      assert.equal(after.game.clue.images[0], before.game.clue.images[0]);
      for (const id of after.game.clue.images) {
        const res = await fetch(`${s.base}/img/${id}`);
        assert.equal(res.headers.get('content-type'), 'image/png');
        assert.deepEqual(Buffer.from(await res.arrayBuffer()).subarray(1, 4).toString(), 'PNG');
      }
      assert.equal((await s.view(code, guessers)).you.shared, true);

      await act({ type: 'show', picture: 1 });
      assert.equal(readdirSync(join(dir, 'images')).length, 1); // only the one that is still needed
      await act({ type: 'lobby' });
      await act({ type: 'quit' });
      assert.deepEqual([...readdirSync(join(dir, 'images')), ...readdirSync(join(dir, 'rooms'))], [`${quiet.code}.json`]);
    } finally {
      await s.stop('SIGKILL');
      rmSync(dir, { recursive: true });
    }
  });
}

test('without a place to write the game still works', { timeout: 30_000 }, async () => {
  const s = await serve(join(fileURLToPath(root), 'package.json', 'impossible'), 20_000 + Math.floor(Math.random() * 20_000));
  try {
    assert.match((await s.post('/api/rooms', { name: 'Anna' })).code, /^[A-Z]{4}$/);
    await sleep(1200);
    assert.equal(s.server.output.match(/not kept/g).length, 1);
  } finally {
    await s.stop('SIGKILL');
  }
});
