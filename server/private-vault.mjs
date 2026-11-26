import { createCipheriv, createDecipheriv, randomBytes } from 'node:crypto';
import { mkdir, readFile, writeFile, rename } from 'node:fs/promises';
import { join } from 'node:path';

export class PrivateVault {
  constructor(directory, name) {
    if (!/^[a-z-]+$/.test(name)) throw new Error('Invalid vault name.');
    this.directory = directory; this.name = name;
    this.file = join(directory, `${name}.json`); this.keyFile = join(directory, `${name}.key`);
  }
  async key(create = false) {
    try { const key = await readFile(this.keyFile); if (key.length !== 32) throw new Error(); return key; }
    catch (error) { if (!create || error.code !== 'ENOENT') throw new Error('The saved connection could not be opened on this home server.'); }
    await mkdir(this.directory, { recursive: true, mode: 0o700 });
    const key = randomBytes(32); await writeFile(this.keyFile, key, { flag: 'wx', mode: 0o600 }); return key;
  }
  async read() {
    let saved;
    try { saved = JSON.parse(await readFile(this.file, 'utf8')); }
    catch (error) { if (error.code === 'ENOENT') return null; throw new Error('The saved connection could not be opened on this home server.'); }
    try {
      const decipher = createDecipheriv('aes-256-gcm', await this.key(), Buffer.from(saved.iv, 'hex'));
      decipher.setAAD(Buffer.from(this.name)); decipher.setAuthTag(Buffer.from(saved.tag, 'hex'));
      return JSON.parse(Buffer.concat([decipher.update(Buffer.from(saved.data, 'hex')), decipher.final()]).toString('utf8'));
    } catch { throw new Error('The saved connection could not be opened on this home server.'); }
  }
  async write(value) {
    const iv = randomBytes(12), cipher = createCipheriv('aes-256-gcm', await this.key(true), iv);
    cipher.setAAD(Buffer.from(this.name));
    const data = Buffer.concat([cipher.update(JSON.stringify(value), 'utf8'), cipher.final()]);
    await writeFile(`${this.file}.tmp`, JSON.stringify({ iv: iv.toString('hex'), tag: cipher.getAuthTag().toString('hex'), data: data.toString('hex') }), { mode: 0o600 });
    await rename(`${this.file}.tmp`, this.file);
  }
}
