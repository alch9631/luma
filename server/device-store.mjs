import { mkdir, readFile, rename, writeFile } from 'node:fs/promises';
import { dirname, join } from 'node:path';
import { parseInventory, normalizeMac } from './inventory.mjs';
import { discoverWiz, queryWiz, toLight, toPilot, isPrivateIp } from './wiz.mjs';

export class DeviceStore {
  devices = new Map();
  pendingDevices = new Map();
  refreshing;
  scanning;
  queues = new Map();
  constructor(file, { query = queryWiz, discover = discoverWiz, pendingFile = join(dirname(file), 'pending-devices.json') } = {}) { this.file = file; this.pendingFile = pendingFile; this.query = query; this.discover = discover; }
  async load() {
    try {
      const rows = JSON.parse(await readFile(this.file, 'utf8'));
      for (const row of rows) if (/^wiz\.[a-f0-9]{12}$/.test(row.id) && isPrivateIp(row.ip)) this.devices.set(row.id, { ...row, available: false });
    } catch { /* Discovery recreates a missing or invalid local registry. */ }
    try {
      const pending = JSON.parse(await readFile(this.pendingFile, 'utf8'));
      for (const row of pending) if (/^tuya\.[a-zA-Z0-9_-]{8,64}$/.test(row.id) && isPrivateIp(row.ip) && row.status === 'needs_key') this.pendingDevices.set(row.id, { ...row, currentState: null, reachable: false });
    } catch { /* Pending inventory is optional. */ }
  }
  listPending() { return [...this.pendingDevices.values()]; }
  async importInventory(document) {
    if (this.scanning) await this.scanning;
    if (this.refreshing) await this.refreshing;
    const imported = parseInventory(document);
    for (const row of imported.wiz) {
      const previous = this.devices.get(row.id);
      this.devices.set(row.id, { ...previous, ...row, name: previous?.name || row.name || 'WiZ light', system: { ...previous?.system, ...row.system }, model: { ...previous?.model, ...row.model } });
    }
    for (const row of imported.pending) this.pendingDevices.set(row.id, { ...this.pendingDevices.get(row.id), ...row });
    await this.save();
    await this.savePending();
    return { importedLights: imported.wiz.length, importedPending: imported.pending.length, skipped: imported.skipped };
  }
  async savePending() {
    const write = async () => {
      await mkdir(dirname(this.pendingFile), { recursive: true, mode: 0o700 });
      await writeFile(`${this.pendingFile}.tmp`, JSON.stringify(this.listPending(), null, 2), { mode: 0o600 });
      await rename(`${this.pendingFile}.tmp`, this.pendingFile);
    };
    this.savingPending = (this.savingPending || Promise.resolve()).catch(() => {}).then(write);
    return this.savingPending;
  }
  async mergeDiscoveredTuya(rows) {
    const seen = new Set(rows.map(row => row.id));
    for (const [id, row] of this.pendingDevices) this.pendingDevices.set(id, { ...row, reachable: seen.has(id) });
    for (const row of rows) {
      const previous = this.pendingDevices.get(row.id);
      this.pendingDevices.set(row.id, { ...row, ...previous, ip: row.ip, protocol: row.protocol, mac: row.mac || previous?.mac || '', productId: row.productId || previous?.productId || null, source: 'lan', reachable: true, lastSeen: row.lastSeen, observedAt: previous?.observedAt || row.observedAt, currentState: null });
    }
    await this.savePending();
    return this.listPending();
  }
  async serialize(id, task) {
    const previous = this.queues.get(id) || Promise.resolve();
    const next = previous.catch(() => {}).then(task); this.queues.set(id, next);
    try { return await next; } finally { if (this.queues.get(id) === next) this.queues.delete(id); }
  }
  async readPilot(device) {
    const pilot = await this.query(device.ip, 'getPilot');
    if (normalizeMac(pilot.mac) !== device.mac) throw new Error('The address now belongs to another device. Refresh discovery before controlling this light.');
    return pilot;
  }
  async save() {
    const payload = JSON.stringify([...this.devices.values()], null, 2);
    const write = async () => {
      await mkdir(dirname(this.file), { recursive: true, mode: 0o700 });
      const temp = `${this.file}.tmp`;
      await writeFile(temp, payload, { mode: 0o600 });
      await rename(temp, this.file);
    };
    this.saving = (this.saving || Promise.resolve()).catch(() => {}).then(write);
    return this.saving;
  }
  async scan({ interfaces } = {}) {
    if (this.scanning) return this.scanning;
    this.scanning = (async () => {
      const discovered = await this.discover(interfaces ? { interfaces } : undefined);
      await Promise.all(discovered.map(row => this.serialize(row.id, async () => {
        const previous = this.devices.get(row.id);
        const [model, pilot] = await Promise.all([this.query(row.ip, 'getModelConfig').catch(() => previous?.model || {}), row.pilot || this.query(row.ip, 'getPilot').catch(() => null)]);
        const available = normalizeMac(pilot?.mac) === row.mac;
        this.devices.set(row.id, { ...previous, ...row, pilot: available ? pilot : previous?.pilot || {}, model, name: previous?.name || (this.devices.size ? `WiZ light ${this.devices.size + 1}` : 'WiZ light'), available });
      })));
      const seen = new Set(discovered.map(row => row.id));
      await Promise.all([...this.devices.keys()].filter(id => !seen.has(id)).map(id => this.serialize(id, async () => {
        const previous = this.devices.get(id);
        try { const pilot = await this.readPilot(previous); this.devices.set(id, { ...previous, pilot, available: true }); }
        catch { this.devices.set(id, { ...previous, available: false }); }
      })));
      await this.save(); return this.list();
    })().finally(() => { this.scanning = undefined; });
    return this.scanning;
  }
  list() { return [...this.devices.values()].map(toLight); }
  async refresh() {
    if (this.refreshing) return this.refreshing;
    this.refreshing = Promise.all([...this.devices.keys()].map(id => this.serialize(id, async () => {
      const device = this.devices.get(id);
      try { const pilot = await this.readPilot(device); this.devices.set(device.id, { ...device, pilot, available: true }); }
      catch { this.devices.set(device.id, { ...device, available: false }); }
    }))).then(() => this.list()).finally(() => { this.refreshing = undefined; });
    return this.refreshing;
  }
  async update(id, change) {
    if (!this.devices.has(id)) throw new Error('Unknown light. Discover your WiZ lights first.');
    return this.serialize(id, async () => {
      const device = this.devices.get(id);
      const currentPilot = await this.readPilot(device);
      const params = toPilot(change, toLight({ ...device, pilot: currentPilot }));
      const result = await this.query(device.ip, 'setPilot', params);
      if (result.success !== true) throw new Error('The light did not confirm this change.');
      const pilot = await this.readPilot(device);
      this.devices.set(id, { ...device, pilot, available: true });
      if (!Object.entries(params).every(([key, value]) => pilot[key] === value)) {
        throw new Error('The light did not confirm this change.');
      }
      return toLight(this.devices.get(id));
    });
  }
}
