import { spawn } from 'node:child_process';
import { access } from 'node:fs/promises';

export const tuyaMessages = {
  runtime_unavailable: 'The Tuya driver is unavailable on the home server. Restart Luma after installing its Tuya support.',
  authentication_failed: 'The device rejected the key or protocol version. Check the local key and try again.',
  connection_failed: 'Could not verify the device. Check its power, address, local key, and protocol. Close the Fitop app and try again.',
  unconfirmed: 'The device did not confirm the requested setting.',
  invalid_config: 'Check the device connection settings.',
};

class Worker {
  buffer = '';
  queue = Promise.resolve();
  closed = false;
  constructor(python, script, { spawnWorker, timeout, idleTimeout }, onClose) {
    this.timeout = timeout; this.idleTimeout = idleTimeout; this.onClose = onClose;
    // One private, line-delimited channel per bulb. No credential arguments.
    this.child = spawnWorker(python, [script, '--persistent'], { stdio: ['pipe', 'pipe', 'ignore'] });
    this.child.on('error', () => this.close(new Error(tuyaMessages.runtime_unavailable)));
    this.child.on('close', () => this.close());
    this.child.stdin.on('error', () => this.close());
    this.child.stdout.on('data', chunk => {
      this.buffer += chunk.toString();
      if (this.buffer.length > 65536) { this.close(); return; }
      let end;
      while ((end = this.buffer.indexOf('\n')) !== -1 && !this.closed) {
        const line = this.buffer.slice(0, end); this.buffer = this.buffer.slice(end + 1);
        if (!this.pending) { this.close(); return; }
        try {
          const result = JSON.parse(line);
          this.finish(result.ok && result.dps && typeof result.dps === 'object' ? null : new Error(tuyaMessages[result.code] || tuyaMessages.connection_failed), result.dps);
        } catch { this.close(); }
      }
    });
  }
  finish(error, dps) {
    const pending = this.pending;
    if (!pending) return;
    this.pending = undefined; clearTimeout(pending.timeout);
    this.idle = setTimeout(() => this.close(), this.idleTimeout); this.idle.unref?.();
    error ? pending.reject(error) : pending.resolve(dps);
  }
  request(payload) {
    // Serialize IPC as well as device access, including direct runtime callers.
    this.queue = this.queue.catch(() => {}).then(() => {
      if (this.closed) throw new Error(tuyaMessages.connection_failed);
      clearTimeout(this.idle);
      return new Promise((resolve, reject) => {
        this.pending = { resolve, reject, timeout: setTimeout(() => this.close(), this.timeout) };
        this.child.stdin.write(JSON.stringify(payload) + '\n');
      });
    });
    return this.queue;
  }
  close(error = new Error(tuyaMessages.connection_failed)) {
    if (this.closed) return;
    this.closed = true;
    this.finish(error); clearTimeout(this.idle);
    this.child.kill(); this.onClose();
  }
}

export function createTuyaRunner({ python, script, spawnWorker = spawn, timeout = 10000, idleTimeout = 15000, checkRuntime = access }) {
  const workers = new Map();
  const query = async (connection, action = 'read', dps) => {
    try { await checkRuntime(python); } catch { throw new Error(tuyaMessages.runtime_unavailable); }
    const id = connection.deviceId;
    let worker = workers.get(id);
    if (!worker) {
      worker = new Worker(python, script, { spawnWorker, timeout, idleTimeout }, () => { if (workers.get(id) === worker) workers.delete(id); });
      workers.set(id, worker);
    }
    return worker.request({ action, ip: connection.ip, deviceId: id, key: connection.key, protocol: connection.protocol, ...(dps ? { dps } : {}) });
  };
  query.close = () => { for (const worker of workers.values()) worker.close(); };
  return query;
}
