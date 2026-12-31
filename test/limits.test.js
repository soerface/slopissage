import test from 'node:test';
import assert from 'node:assert/strict';
import { Limit, clientKey } from '../limits.js';

test('a limit counts per client and window', async () => {
  const limit = new Limit(2, 20);
  assert.deepEqual([limit.take('a'), limit.take('a'), limit.take('a'), limit.take('b')], [true, true, false, true]);
  await new Promise((resolve) => setTimeout(resolve, 30));
  assert.equal(limit.take('a'), true);
});

test('clients cannot choose their address', () => {
  const req = (ip, forwarded) => ({ headers: forwarded ? { 'x-forwarded-for': forwarded } : {}, socket: { remoteAddress: ip } });
  assert.equal(clientKey(req('::ffff:10.0.0.1'), false), '10.0.0.1');
  assert.equal(clientKey(req('127.0.0.1', '6.6.6.6'), false), '127.0.0.1');
  assert.equal(clientKey(req('127.0.0.1', '6.6.6.6, 1.2.3.4'), true), '1.2.3.4');
  assert.equal(clientKey(req('2001:db8:1:2:3:4:5:6'), false), '2001:db8:1:2');
  assert.equal(clientKey(req('2001:db8::1'), false), '2001:db8:0:0');
});
