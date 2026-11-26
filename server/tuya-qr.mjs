import { spawn } from 'node:child_process';
import { randomBytes } from 'node:crypto';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
const project = fileURLToPath(new URL('../', import.meta.url));
const messages = {
  invalid_user_code: 'Enter the User Code from Fitop’s Account and Security screen. It is case sensitive.',
  qr_rejected: 'Tuya could not create an authorization QR code. Check your User Code. This account may not support the Tuya sharing integration.',
  app_not_supported: 'This app rejected QR authorization. Use the same Smart Life or Tuya Smart app that supplied the User Code. Fitop accounts may require a provider-supported connection or local device key.',
  device_not_shared: 'Authorization succeeded, but this bulb was not shared. Check that it belongs to the account you approved and allow access to this bulb.',
  local_key_unavailable: 'Authorization succeeded, but Tuya did not provide local connection access for this bulb.',
  invalid_endpoint: 'Tuya returned an unsupported authorization server. No connection was saved.',
  runtime_unavailable: 'QR support is unavailable on the home server. Run Luma’s Tuya setup and restart the bridge.',
  cloud_failed: 'Could not contact Tuya. Check the home server’s internet connection and try again.',
  invalid_config: 'The authorization session is invalid. Create a new QR code.',
};
export function runSharing(input) {
  return new Promise((resolve, reject) => {
    const child = spawn(join(project, '.luma', 'tuya-env', 'bin', 'python'), [join(project, 'server', 'tuya-sharing-worker.py')], { stdio: ['pipe', 'pipe', 'ignore'] });
    let output = '', ended = false;
    const finish = (error, result) => { if (ended) return; ended = true; clearTimeout(timer); if (error) { child.kill(); reject(error); } else resolve(result); };
    const timer = setTimeout(() => finish(new Error(messages.cloud_failed)), 18000);
    child.on('error', () => finish(new Error(messages.runtime_unavailable)));
    child.stdout.on('data', chunk => { output += chunk; if (output.length > 256 * 1024) finish(new Error(messages.cloud_failed)); });
    child.stdin.on('error', () => {});
    child.on('close', () => {
      if (ended) return;
      try { const result = JSON.parse(output); if (!result.ok) finish(new Error(messages[result.code] || messages.cloud_failed)); else finish(null, result); }
      catch { finish(new Error(messages.cloud_failed)); }
    });
    child.stdin.end(JSON.stringify(input));
  });
}

export class TuyaQr {
  sessions = new Map();
  constructor(tuya, { query = runSharing, now = Date.now } = {}) { this.tuya = tuya; this.query = query; this.now = now; }
  prune() { for (const [id, row] of this.sessions) if (row.expiresAt <= this.now()) this.sessions.delete(id); }
  async start(candidate, input, principal) {
    this.prune();
    const userCode = typeof input?.userCode === 'string' ? input.userCode.trim() : '';
    if (!/^[A-Za-z0-9_-]{4,100}$/.test(userCode)) throw new Error(messages.invalid_user_code);
    for (const [id, row] of this.sessions) if (row.candidate.id === candidate.id && row.principal === principal) this.sessions.delete(id);
    if (this.sessions.size >= 8) throw new Error('Too many authorization sessions are open. Close one or try again in five minutes.');
    const row = { candidate, principal, userCode, expiresAt: this.now() + 5 * 60 * 1000, input: { name: input.name, ip: candidate.ip, protocol: candidate.protocol, minKelvin: 2700, maxKelvin: 6500 } };
    const result = await this.query({ action: 'start', userCode });
    row.token = result.token;
    const id = randomBytes(24).toString('hex'); this.sessions.set(id, row);
    const timer = setTimeout(() => this.sessions.delete(id), 5 * 60 * 1000); timer.unref?.();
    return { status: 'pending', sessionId: id, image: result.image, expiresAt: row.expiresAt };
  }
  get(id, candidate, principal) {
    this.prune(); const row = this.sessions.get(id);
    if (!row || row.candidate.id !== candidate.id || row.principal !== principal) throw new Error('This QR code expired or was cancelled. Create a new QR code.');
    return row;
  }
  cancel(id, candidate, principal) { this.get(id, candidate, principal); this.sessions.delete(id); }
  async check(id, candidate, principal) {
    const row = this.get(id, candidate, principal);
    if (row.result) return row.result;
    if (row.checking) return row.checking;
    if (!row.auth && row.lastChecked && this.now() - row.lastChecked < 2000) return { status: 'pending' };
    row.checking = this.complete(id, row).finally(() => { row.checking = undefined; row.lastChecked = this.now(); });
    return row.checking;
  }
  async complete(id, row) {
    if (!row.auth) {
      const response = await this.query({ action: 'poll', userCode: row.userCode, token: row.token });
      if (response.status === 'expired') { this.sessions.delete(id); return { status: 'expired' }; }
      if (response.status !== 'approved') return { status: 'pending' };
      row.auth = response.auth;
    }
    this.get(id, row.candidate, row.principal);
    if (!row.connection) row.connection = await this.query({ action: 'device', userCode: row.userCode, auth: row.auth, deviceId: row.candidate.deviceId });
    this.get(id, row.candidate, row.principal);
    // The cloud session never reaches the browser or disk. Local verification
    // reads the bulb before the existing encrypted vault can save its key.
    const light = await this.tuya.authorize(row.candidate, { ...row.input, name: row.input.name || row.connection.name, localKey: row.connection.localKey });
    row.result = { status: 'connected', light };
    delete row.userCode; delete row.auth; delete row.connection; delete row.token;
    return row.result;
  }
}
