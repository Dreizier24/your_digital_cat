import { mkdir, readFile, writeFile, rename } from 'node:fs/promises';
import { join } from 'node:path';
export class Store {
  constructor(dir) { this.dir = dir; this.data = { users: {}, offset: 0 }; }
  async load() {
    await mkdir(this.dir, { recursive: true });
    try { this.data = JSON.parse(await readFile(join(this.dir, 'state.json'), 'utf8')); }
    catch (e) { if (e.code !== 'ENOENT') throw new Error('Не удалось прочитать data/state.json. Проверьте файл и резервную копию.'); }
  }
  user(id) { return this.data.users[id] ??= { mode: null, diary: [], days: {} }; }
  async save() {
    const file = join(this.dir, 'state.json');
    await writeFile(file + '.tmp', JSON.stringify(this.data, null, 2), { mode: 0o600 });
    await rename(file + '.tmp', file);
  }
}
