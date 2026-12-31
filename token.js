// The secret that painters show to the game. Either given as PAINTER_TOKEN, or in a file that both
// can read (TOKEN_FILE), which the game creates on its first start.
import { randomBytes } from 'node:crypto';
import { readFileSync, writeFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';

export function painterToken({ create = false } = {}) {
  if (process.env.PAINTER_TOKEN) return process.env.PAINTER_TOKEN;
  const file = process.env.TOKEN_FILE ?? fileURLToPath(new URL('.painter-token', import.meta.url));
  try {
    return readFileSync(file, 'utf8').trim();
  } catch (error) {
    if (error.code !== 'ENOENT' || !create) throw error;
  }
  const token = randomBytes(24).toString('base64url');
  writeFileSync(file, token, { mode: 0o600 });
  return token;
}
