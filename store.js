// Keeps the rooms and their pictures on disk, so that an update of the game doesn't end any games.
// Everything is written synchronously: it is little, and at the end there is no time to wait.
import { mkdirSync, readFileSync, readdirSync, renameSync, rmSync, statSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';

export class Store {
  /** Without a directory, or if it can't be written, nothing is kept. */
  constructor(dir) {
    this.dir = dir;
    if (!dir) return;
    try {
      mkdirSync(join(dir, 'rooms'), { recursive: true, mode: 0o700 });
      mkdirSync(join(dir, 'images'), { recursive: true, mode: 0o700 });
    } catch (error) {
      this.giveUp(error);
    }
  }

  giveUp(error) {
    console.error(`rooms are not kept over a restart: ${error.message}`);
    this.dir = null;
  }

  write(path, data) {
    if (!this.dir) return;
    const file = join(this.dir, path);
    try {
      writeFileSync(`${file}.tmp`, data, { mode: 0o600 });
      renameSync(`${file}.tmp`, file); // never half a file
    } catch (error) {
      this.giveUp(error);
    }
  }

  remove(path) {
    if (this.dir) rmSync(join(this.dir, path), { force: true });
  }

  files(kind, pattern) {
    if (!this.dir) return [];
    const files = [];
    for (const name of readdirSync(join(this.dir, kind))) {
      const match = pattern.exec(name);
      if (match) files.push({ match, path: `${kind}/${name}`, time: statSync(join(this.dir, kind, name)).mtimeMs });
      else this.remove(`${kind}/${name}`); // left over from a crash
    }
    return files.sort((a, b) => a.time - b.time);
  }

  read(path) {
    return readFileSync(join(this.dir, path));
  }

  saveRoom(room) {
    this.write(`rooms/${room.code}.json`, JSON.stringify(room.serialize()));
  }

  removeRoom(code) {
    this.remove(`rooms/${code}.json`);
  }

  saveImage(id, { code, data }) {
    this.write(`images/${code}.${id}.png`, data);
  }

  removeImage(id, code) {
    this.remove(`images/${code}.${id}.png`);
  }

  /** What was saved, as { code, data() }. */
  rooms() {
    return this.files('rooms', /^([A-Z]{4})\.json$/).map(({ match, path }) => ({ code: match[1], data: () => JSON.parse(this.read(path)) }));
  }

  /** Oldest first, as { id, code, data() }. */
  images() {
    return this.files('images', /^([A-Z]{4})\.([\w-]+)\.png$/).map(({ match, path }) => ({ id: match[2], code: match[1], data: () => this.read(path) }));
  }
}
