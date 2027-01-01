import test from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { crc32 } from 'node:zlib';
import { zip } from '../public/zip.js';

test('a ZIP file with names in UTF-8', () => {
  const text = new TextEncoder().encode('Hallo');
  const file = Buffer.from(zip([{ name: 'größe.txt', data: text }, { name: 'leer', data: new Uint8Array() }]));
  assert.equal(file.readUInt32LE(0), 0x04034b50);
  assert.equal(file.readUInt32LE(14), crc32(text));
  assert.equal(file.toString('utf8', 30, 30 + file.readUInt16LE(26)), 'größe.txt');
  const end = file.length - 22;
  assert.equal(file.readUInt32LE(end), 0x06054b50);
  assert.equal(file.readUInt16LE(end + 10), 2);
  assert.equal(file.readUInt32LE(file.readUInt32LE(end + 16)), 0x02014b50);
});

test('other programs can read it', (t) => {
  if (spawnSync('python3', ['--version']).status !== 0) return t.skip('needs python3');
  const dir = mkdtempSync(join(tmpdir(), 'slopissage-zip-'));
  try {
    const path = join(dir, 'a.zip');
    writeFileSync(path, zip([{ name: 'käse.png', data: Uint8Array.from({ length: 70_000 }, (_, i) => i % 251) }, { name: 'b.txt', data: new TextEncoder().encode('b') }]));
    const script = 'import sys,zipfile\nz=zipfile.ZipFile(sys.argv[1])\nassert z.testzip() is None\nprint([(i.filename,i.file_size) for i in z.infolist()])';
    const result = spawnSync('python3', ['-c', script, path], { encoding: 'utf8' });
    assert.equal(result.stdout.trim(), "[('käse.png', 70000), ('b.txt', 1)]", result.stderr);
  } finally {
    rmSync(dir, { recursive: true });
  }
});
