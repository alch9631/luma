import { createCipheriv, createDecipheriv, randomBytes } from 'node:crypto';
import { mkdir, readFile, writeFile, rename } from 'node:fs/promises';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { validateAuthorization, tuyaLight, tuyaCommand } from './tuya-protocol.mjs';
import { createTuyaRunner } from './tuya-runtime.mjs';
const project = fileURLToPath(new URL('../', import.meta.url));
export const runTuya = createTuyaRunner({ python: join(project, '.luma', 'tuya-env', 'bin', 'python'), script: join(project, 'server', 'tuya-worker.py') });
export class TuyaStore {
  connections = new Map();
  queues = new Map();
  pendingUpdates = new Map();
  observedAt = new Map();
  refreshing;
  constructor(directory, { query = runTuya, now = Date.now } = {}) { this.directory = directory; this.query = query; this.now = now; }
  start() {
    if (this.pollTimer) return;
    const refresh = () => void this.refresh().catch(() => {});
    refresh(); this.pollTimer = setInterval(refresh, 4000); this.pollTimer.unref?.();
  }
  close() { clearInterval(this.pollTimer); this.pollTimer = undefined; this.query.close?.(); }
  fresh(id, age = 5000) { return this.connections.get(id)?.available && this.observedAt.has(id) && this.now() - this.observedAt.get(id) < age; }
  has(id) { return this.connections.has(id); }
  deviceKey(id) { return this.connections.get(id)?.key ?? null; }
  list() { return [...this.connections.values()].map(row => tuyaLight(row, row.snapshot, row.available)); }
  async masterKey(create = false) {
    const path = join(this.directory, 'tuya-master.key');
    try { const value = await readFile(path); if (value.length !== 32) throw new Error(); return value; }
    catch { if (!create) throw new Error('Saved Tuya credentials could not be opened. Authorize the bulb again.'); }
    await mkdir(this.directory, { recursive: true, mode: 0o700 });
    const value = randomBytes(32); await writeFile(path, value, { mode: 0o600, flag: 'wx' }); return value;
  }
  async load() {
    try {
      const rows = JSON.parse(await readFile(join(this.directory, 'tuya-connections.json'), 'utf8'));
      const master = await this.masterKey();
      for (const row of rows) {
        try {
          const decipher = createDecipheriv('aes-256-gcm', master, Buffer.from(row.secret.iv, 'hex')); decipher.setAAD(Buffer.from(row.id)); decipher.setAuthTag(Buffer.from(row.secret.tag, 'hex'));
          const key = Buffer.concat([decipher.update(Buffer.from(row.secret.data, 'hex')), decipher.final()]).toString();
          const connection = validateAuthorization({ id: row.id, deviceId: row.deviceId, ip: row.ip, mac: row.mac }, { ...row, localKey: key });
          tuyaLight(connection, row.snapshot, false);
          this.connections.set(row.id, { ...connection, snapshot: row.snapshot, available: false });
        } catch { /* Invalid entries return to pending setup rather than gaining access. */ }
      }
    } catch { /* A missing vault leaves candidates available for authorization. */ }
  }
  async save() {
    const write = async () => {
      const master = await this.masterKey(true);
      const rows = [...this.connections.values()].map(row => {
        const iv = randomBytes(12), cipher = createCipheriv('aes-256-gcm', master, iv);
        cipher.setAAD(Buffer.from(row.id));
        const data = Buffer.concat([cipher.update(row.key, 'utf8'), cipher.final()]);
        const { key, available, ...metadata } = row;
        return { ...metadata, secret: { iv: iv.toString('hex'), tag: cipher.getAuthTag().toString('hex'), data: data.toString('hex') } };
      });
      const file = join(this.directory, 'tuya-connections.json');
      await writeFile(`${file}.tmp`, JSON.stringify(rows, null, 2), { mode: 0o600 }); await rename(`${file}.tmp`, file);
    };
    this.saving = (this.saving || Promise.resolve()).catch(() => {}).then(write);
    return this.saving;
  }

  async serialize(id, task) {
    const previous = this.queues.get(id) || Promise.resolve();
    const next = previous.catch(() => {}).then(task); this.queues.set(id, next);
    try { return await next; } finally { if (this.queues.get(id) === next) this.queues.delete(id); }
  }
  async authorize(candidate, input) {
    const connection = validateAuthorization(candidate, input);
    return this.serialize(candidate.id, async () => {
      const snapshot = await this.query(connection, 'read'); // Verification never writes device settings.
      const light = tuyaLight(connection, snapshot, true);
      const previous = this.connections.get(candidate.id);
      this.connections.set(candidate.id, { ...connection, snapshot, available: true });
      try { await this.save(); } catch { if (previous) this.connections.set(candidate.id, previous); else this.connections.delete(candidate.id); throw new Error('Connection verified, but it could not be saved on the home server. Try again.'); }
      this.observedAt.set(candidate.id, this.now());
      return light;
    });
  }
  async refresh() {
    if (this.refreshing) return this.refreshing;
    this.refreshing = Promise.all([...this.connections.keys()].filter(id => !this.queues.has(id) && !this.fresh(id, 2000)).map(id => this.serialize(id, async () => {
      const row = this.connections.get(id);
      try { const snapshot = await this.query(row, 'read'); tuyaLight(row, snapshot); this.connections.set(id, { ...row, snapshot, available: true }); this.observedAt.set(id, this.now()); }
      catch { this.connections.set(id, { ...row, available: false }); this.observedAt.delete(id); }
    }))).then(() => this.list()).finally(() => { this.refreshing = undefined; });
    return this.refreshing;
  }
  async update(id, change) {
    if (!this.has(id)) throw new Error('Authorize this Tuya device first.');
    // Validate each request before merging rapid edits waiting for the same bulb.
    tuyaCommand(this.connections.get(id), this.connections.get(id).snapshot, change);
    const pending = this.pendingUpdates.get(id);
    if (pending) { pending.change = { ...pending.change, ...change }; return pending.promise; }
    const batch = { change: { ...change } };
    this.pendingUpdates.set(id, batch);
    batch.promise = this.serialize(id, async () => {
      this.pendingUpdates.delete(id);
      const row = this.connections.get(id);
      try {
        // Reuse only recently verified state; the write still reads back the bulb.
        const before = this.fresh(id) ? row.snapshot : await this.query(row, 'read');
        const command = tuyaCommand(row, before, batch.change);
        const snapshot = await this.query(row, 'write', command);
        const light = tuyaLight(row, snapshot, true); this.connections.set(id, { ...row, snapshot, available: true }); this.observedAt.set(id, this.now()); return light;
      } catch (error) {
        this.connections.set(id, { ...row, available: false }); this.observedAt.delete(id); throw error;
      }
    });
    return batch.promise;
  }
  async reconnectDiscovered(rows) {
    await Promise.all(rows.filter(device => this.has(device.id)).map(device => this.serialize(device.id, async () => {
      const previous = this.connections.get(device.id);
      if (previous.ip === device.ip && previous.protocol === device.protocol) return;
      try {
        const connection = validateAuthorization(previous, { ...previous, ip: device.ip, protocol: device.protocol, localKey: previous.key });
        const snapshot = await this.query(connection, 'read'); tuyaLight(connection, snapshot);
        this.connections.set(device.id, { ...connection, snapshot, available: true });
        try { await this.save(); this.observedAt.set(device.id, this.now()); } catch { this.connections.set(device.id, previous); }
      } catch { /* Keep the last authorized address if a discovered address cannot be verified. */ }
    })));
  }
}
