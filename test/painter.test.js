import test from 'node:test';
import assert from 'node:assert/strict';
import { stripPng } from '../painter.js';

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
