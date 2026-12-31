import test from 'node:test';
import assert from 'node:assert/strict';
import { Metrics } from '../metrics.js';
import { Studio } from '../studio.js';
import { noise } from '../painter/worker.js';

const studio = (options) => new Studio(new Metrics(), { pollTimeout: 20, grace: 0, jobTimeout: 50, ...options });
const png = noise(4);

test('a painter gets the job and delivers the picture', async () => {
  const s = studio();
  const picture = s.paint('cat', 'bad');
  const job = await s.next();
  assert.deepEqual([job.prompt, job.quality], ['cat', 'bad']);
  assert.ok(s.open);
  assert.equal(s.deliver(job.id, png), true);
  assert.deepEqual(await picture, { type: 'image/png', data: png });
  assert.equal(s.deliver(job.id, png), false);
  const text = s.metrics.text();
  assert.match(text, /slopissage_pictures_total\{quality="bad",result="ok"\} 1/);
  assert.match(text, /slopissage_painting_seconds_total\{quality="bad"\} [\d.]+/);
  assert.match(text, /slopissage_queue_seconds_count 1/);
});

test('a waiting painter gets new jobs at once, in order, one each', async () => {
  const s = studio({ pollTimeout: 5000 });
  const [a, b] = [s.next(), s.next()];
  s.paint('one', 'bad').catch(() => {});
  s.paint('two', 'bad').catch(() => {});
  s.paint('three', 'bad').catch(() => {});
  assert.deepEqual([(await a).prompt, (await b).prompt], ['one', 'two']);
  assert.equal(s.queue.length, 1);
});

test('open only while painters are there', async () => {
  const s = studio();
  assert.equal(s.open, false);
  const poll = s.next();
  assert.equal(s.open, true);
  assert.equal(await poll, null);
  await new Promise((resolve) => setTimeout(resolve, 5));
  assert.equal(s.open, false);

  const gone = new AbortController();
  const aborted = s.next(gone.signal);
  gone.abort();
  assert.equal(await aborted, null);
  assert.equal(s.waiting.size, 0);
});

test('failures, bad pictures and lost painters', async () => {
  const s = studio();
  for (const [answer, reason] of [[null, 'failed'], [Buffer.from('<svg/>'), 'failed'], [undefined, 'timeout']]) {
    const picture = s.paint('cat', 'bad');
    const job = await s.next();
    if (answer !== undefined) s.deliver(job.id, answer);
    await assert.rejects(picture, { message: reason });
  }
  assert.equal(s.active.size, 0);
});

test('jobs of stopped games are skipped, and the queue has an end', async () => {
  const s = studio({ maxQueue: 2, jobTimeout: 5000 });
  const cancelled = assert.rejects(s.paint('old', 'bad', () => false), { message: 'cancelled' });
  s.paint('new', 'bad').catch(() => {});
  assert.equal(s.full, true);
  const job = await s.next();
  assert.equal(job.prompt, 'new');
  await cancelled;
  s.deliver(job.id, null);
});
