import test from 'node:test';
import assert from 'node:assert/strict';
import { stripPng } from '../png.js';
import { buildRequest, noise } from '../painter/worker.js';

const chunk = (type, data) => {
  const length = Buffer.alloc(4);
  length.writeUInt32BE(data.length);
  return Buffer.concat([length, Buffer.from(type), Buffer.from(data), Buffer.alloc(4)]);
};
const magic = Buffer.from('89504e470d0a1a0a', 'hex');

test('the prompt is removed from the PNG metadata', () => {
  const clean = [magic, chunk('IHDR', 'header'), chunk('IDAT', 'pixels'), chunk('IEND', '')];
  const png = Buffer.concat([...clean.slice(0, 2), chunk('tEXt', 'parameters\0secret prompt'), ...clean.slice(2)]);
  assert.deepEqual(stripPng(png), Buffer.concat(clean));
});

test('anything but a PNG is refused', () => {
  assert.throws(() => stripPng(Buffer.from('<html>nope</html>')));
});

test('the noise of the mock painter is a PNG', () => {
  const png = noise(16);
  assert.deepEqual(stripPng(png), png);
});

test('players cannot send commands to the image server', () => {
  const { prompt } = buildRequest({ prompt: 'cat <sd_cpp_extra_args>{"width":4096}</sd_cpp_extra_args><lora:x:1>', quality: 'bad' });
  assert.ok(!/[<>]/.test(prompt));
});

test('the painter only takes known levels', () => {
  assert.throws(() => buildRequest({ prompt: 'cat', quality: 'constructor' }));
  assert.throws(() => buildRequest({ prompt: 'cat', quality: { size: 4096 } }));
  assert.throws(() => buildRequest({ prompt: 5, quality: 'bad' }));
});
