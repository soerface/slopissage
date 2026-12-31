// Where the pictures are ordered. Painters (painter/worker.js) ask here for work and send the
// pictures back, so the game never has to reach them: they may run on another computer, behind any
// router, and come and go.
import { randomBytes } from 'node:crypto';
import { stripPng } from './png.js';

const SECOND = 1000;

export class Studio {
  /** @param metrics from metrics.js */
  constructor(metrics, { maxQueue = 30, jobTimeout = 120 * SECOND, pollTimeout = 25 * SECOND, grace = 10 * SECOND } = {}) {
    Object.assign(this, { metrics, maxQueue, jobTimeout, pollTimeout, grace });
    this.queue = [];
    this.active = new Map(); // id -> job
    this.waiting = new Set(); // painters without work, as functions that take a job or null
    this.lastSeen = -Infinity;
  }

  /** Is any painter there? A short absence between two requests doesn't count. */
  get open() {
    return this.waiting.size > 0 || this.active.size > 0 || Date.now() - this.lastSeen < this.grace;
  }

  get full() {
    return this.queue.length >= this.maxQueue;
  }

  /** Resolves to { type, data }. The job is skipped if nobody wants it any more when it is due. */
  paint(prompt, quality, wanted = () => true) {
    return new Promise((resolve, reject) => {
      const job = { id: randomBytes(12).toString('base64url'), prompt, quality, wanted, resolve, reject, ordered: Date.now() };
      job.timer = setTimeout(() => this.end(job, 'timeout'), this.jobTimeout + this.queue.length * 15 * SECOND);
      this.queue.push(job);
      this.dispatch();
    });
  }

  /** For a painter: the next job, or null after a while. `signal` tells that the painter has gone. */
  next(signal) {
    this.lastSeen = Date.now();
    return new Promise((resolve) => {
      const take = (job) => {
        clearTimeout(timer);
        this.waiting.delete(take);
        this.lastSeen = Date.now();
        resolve(job);
      };
      const timer = setTimeout(take, this.pollTimeout, null);
      signal?.addEventListener('abort', () => take(null), { once: true });
      this.waiting.add(take);
      this.dispatch();
    });
  }

  dispatch() {
    while (this.queue.length && this.waiting.size) {
      const job = this.queue.shift();
      if (!job.wanted()) {
        this.end(job, 'cancelled');
        continue;
      }
      job.started = Date.now();
      this.metrics.wait.observe((job.started - job.ordered) / SECOND);
      clearTimeout(job.timer);
      job.timer = setTimeout(() => this.end(job, 'timeout'), this.jobTimeout);
      this.active.set(job.id, job);
      const [painter] = this.waiting;
      painter({ id: job.id, prompt: job.prompt, quality: job.quality });
    }
  }

  /** For a painter: `png` is null if it failed. False if nobody waits for this picture any more. */
  deliver(id, png) {
    this.lastSeen = Date.now();
    const job = this.active.get(id);
    if (!job) return false;
    try {
      if (!png) throw new Error('painter failed');
      this.end(job, 'ok', { type: 'image/png', data: stripPng(png) });
    } catch {
      this.end(job, 'failed');
    }
    return true;
  }

  end(job, result, picture) {
    clearTimeout(job.timer);
    this.active.delete(job.id);
    this.queue = this.queue.filter((other) => other !== job);
    this.metrics.pictures.add(1, { quality: job.quality, result });
    if (job.started) this.metrics.painting.add((Date.now() - job.started) / SECOND, { quality: job.quality });
    if (picture) job.resolve(picture);
    else job.reject(new Error(result));
  }
}
