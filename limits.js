/** Allows `max` events per key in each window of time. */
export class Limit {
  constructor(max, windowMs) {
    Object.assign(this, { max, windowMs, counts: new Map(), start: Date.now() });
  }

  take(key) {
    if (Date.now() - this.start > this.windowMs) {
      this.counts.clear();
      this.start = Date.now();
    }
    const count = (this.counts.get(key) ?? 0) + 1;
    this.counts.set(key, count);
    return count <= this.max;
  }
}

/** Who to count for: a whole /64 in IPv6, as every household has that many addresses. */
export function clientKey(req, trustProxy) {
  // The last entry is the one our own proxy has added, the others can be made up.
  const forwarded = trustProxy ? req.headers['x-forwarded-for']?.split(',').at(-1).trim() : null;
  const ip = (forwarded || req.socket.remoteAddress || '').replace(/^::ffff:/, '');
  if (!ip.includes(':')) return ip;
  const [head, tail] = ip.split('::');
  const groups = head.split(':');
  if (tail !== undefined) while (groups.length < 4) groups.push('0');
  return groups.slice(0, 4).join(':');
}
