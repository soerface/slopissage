import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { EN, inGerman } from '../public/i18n.js';
import { GameError, QUIPS } from '../game.js';

const read = (file) => readFileSync(new URL(`../${file}`, import.meta.url), 'utf8');
const STRING = String.raw`'((?:[^'\\]|\\.)*)'`;
const all = (text, pattern) => [...text.matchAll(new RegExp(pattern, 'g'))].map((m) => m[1].replaceAll("\\'", "'"));
const app = read('public/app.js') + read('public/gallery.js');
const settings = app.slice(app.indexOf('const SETTINGS'), app.indexOf('};', app.indexOf('const SETTINGS')));

const used = new Set([
  ...all(app, String.raw`\bt\(${STRING}`),
  ...all(app, String.raw`\bt\([^'()]*\?\s*${STRING}`), // t(condition ? 'one' : 'other')
  ...all(app, String.raw`\bt\([^'()]*\?\s*'(?:[^'\\]|\\.)*'\s*:\s*${STRING}`),
  ...all(settings, STRING).filter((s) => /^[A-ZÄÖÜ1-9]/.test(s) && !/^\d$/.test(s)),
  ...all(app.match(/const TEAM = .*/)[0], STRING),
  ...all(read('public/index.html'), 'data-t(?:-label)?="([^"]*)"'),
  ...all(read('game.js') + read('server.js'), String.raw`(?:GameError|Refused)\(${STRING}`),
  ...all(read('game.js') + read('server.js'), String.raw`\(master \? ${STRING}`),
  ...all(read('server.js'), String.raw`error: ${STRING}`).filter((s) => !['wrong token', 'not found'].includes(s)),
  ...all(read('game.js'), "'((?:Team Rot|Team Blau|Ihr) braucht[^']*)'"),
  ...QUIPS,
]);

test('every text has an English version', () => {
  assert.ok(used.size > 200);
  assert.deepEqual([...used].filter((text) => !EN[text]), []);
});

test('the dictionary has nothing that is not used', () => {
  const sources = app + read('game.js') + read('server.js') + read('public/index.html');
  assert.deepEqual(Object.keys(EN).filter((text) => !sources.includes(text.replaceAll("'", "\\'"))), []);
});

test('translations keep their parameters', () => {
  const params = (text) => (text.match(/\{\w+\}/g) ?? []).sort().join();
  for (const [de, en] of Object.entries(EN)) assert.equal(params(en), params(de), de);
});

test('errors carry their text and parameters for the translation', () => {
  const error = new GameError('Höchstens {max} Zeichen.', { max: 5 });
  assert.equal(error.message, 'Höchstens 5 Zeichen.');
  assert.deepEqual([error.text, error.params], ['Höchstens {max} Zeichen.', { max: 5 }]);
  assert.equal(inGerman('Wörter|Einstellung'), 'Wörter');
});

test('no text is shown without being translated', () => {
  const constants = [settings, app.match(/const TEAM = .*/)[0]];
  const rest = constants.reduce((text, part) => text.replace(part, ''), app)
    .replace(new RegExp(String.raw`\bt\([^'()]*(?:\?\s*)?${STRING}(?:\s*:\s*${STRING})?`, 'g'), '');
  const texts = Object.keys(EN).filter((text) => EN[text] !== text);
  assert.deepEqual(texts.filter((text) => rest.includes(`'${text.replaceAll("'", "\\'")}'`) || rest.includes(`>${text}<`)), []);
});

test('every button has exactly one action', () => {
  const start = app.indexOf('const DO = {');
  const actions = [...app.slice(start, app.indexOf('\n};', start)).matchAll(/^ {2}(\w+):/gm)].map((m) => m[1]);
  assert.equal(new Set(actions).size, actions.length);
  const buttons = [...(app + read('public/index.html')).matchAll(/data-do="(\w+)"/g)].map((m) => m[1]);
  assert.deepEqual([...new Set(buttons)].filter((name) => !actions.includes(name)), []);
});
