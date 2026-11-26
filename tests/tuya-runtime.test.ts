import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { EventEmitter } from 'node:events';
import { PassThrough } from 'node:stream';
import { createTuyaRunner } from '../server/tuya-runtime.mjs';

const connection = { deviceId: 'testdevice12345', ip: '192.168.1.30', key: 'demo$Key12345678', protocol: '3.4' };
const dps = { '20': false, '21': 'white', '22': 500 };
const runners: any[] = [];
const flush = async () => { for (let i = 0; i < 8; i++) await Promise.resolve(); };
class Child extends EventEmitter {
  stdin = new PassThrough();
  stdout = new PassThrough();
  requests: any[] = [];
  kill = vi.fn(() => { this.emit('close', 0); return true; });
  constructor() { super(); this.stdin.on('data', raw => this.requests.push(JSON.parse(raw.toString()))); }
  reply(result = { ok: true, dps }) { this.stdout.write(JSON.stringify(result) + '\n'); }
}
function runtime(options = {}) {
  const children: Child[] = [];
  const spawnWorker = vi.fn(() => { const child = new Child(); children.push(child); return child; });
  const query = createTuyaRunner({ python: '/private/python', script: '/private/tuya-worker.py', spawnWorker, checkRuntime: async () => {}, timeout: 1000, idleTimeout: 15000, ...options });
  runners.push(query);
  return { query, children, spawnWorker };
}
beforeEach(() => vi.useFakeTimers());
afterEach(() => { runners.splice(0).forEach(query => query.close()); vi.useRealTimers(); });

describe('persistent Tuya runtime', () => {
  it('reuses one worker and keeps credentials in stdin', async () => {
    const { query, children, spawnWorker } = runtime();
    const first = query(connection); await flush(); children[0].reply(); await first;
    const second = query(connection, 'write', { '20': true }); await flush(); children[0].reply(); await second;
    expect(spawnWorker).toHaveBeenCalledOnce();
    expect(spawnWorker.mock.calls[0]).toEqual(['/private/python', ['/private/tuya-worker.py', '--persistent'], { stdio: ['pipe', 'pipe', 'ignore'] }]);
    expect(children[0].requests.map(request => request.action)).toEqual(['read', 'write']);
    expect(children[0].requests[1]).toMatchObject({ key: connection.key, dps: { '20': true } });
    expect(JSON.stringify(spawnWorker.mock.calls)).not.toContain(connection.key);
  });
  it('serializes direct requests and accepts replies split across chunks', async () => {
    const { query, children } = runtime();
    const first = query(connection), second = query(connection); await flush();
    expect(children[0].requests).toHaveLength(1);
    const reply = JSON.stringify({ ok: true, dps });
    children[0].stdout.write(reply.slice(0, 10)); children[0].stdout.write(reply.slice(10) + '\n');
    await first; await flush(); expect(children[0].requests).toHaveLength(2);
    children[0].reply(); expect(await second).toEqual(dps);
  });
  it('expires idle workers and reconnects on the next request', async () => {
    const { query, children } = runtime();
    const first = query(connection); await flush(); children[0].reply(); await first;
    await vi.advanceTimersByTimeAsync(15000); expect(children[0].kill).toHaveBeenCalledOnce();
    const next = query(connection); await flush(); expect(children).toHaveLength(2);
    children[1].reply(); await next;
  });
  it('times out without replaying writes and creates a fresh worker for recovery', async () => {
    const { query, children } = runtime();
    const failed = query(connection, 'write', { '20': true });
    const assertion = expect(failed).rejects.toThrow('Could not verify');
    await flush(); await vi.advanceTimersByTimeAsync(1000); await assertion;
    expect(children[0].requests).toHaveLength(1); expect(children[0].kill).toHaveBeenCalledOnce();
    const recovery = query(connection); await flush(); children[1].reply(); await recovery;
    expect(children[1].requests[0].action).toBe('read');
  });
  it('returns sanitized worker errors and rejects malformed output', async () => {
    const { query, children } = runtime();
    const failed = query(connection);
    const assertion = expect(failed).rejects.toThrow('rejected the key');
    await flush(); children[0].reply({ ok: false, code: 'authentication_failed', payload: connection } as any); await assertion;
    const broken = query(connection); const invalid = expect(broken).rejects.toThrow('Could not verify');
    await flush(); children[0].stdout.write('invalid ' + connection.key + '\n'); await invalid;
    expect(children[0].kill).toHaveBeenCalledOnce();
  });
  it('keeps independent bulbs on separate workers', async () => {
    const { query, children } = runtime();
    const one = query(connection), two = query({ ...connection, deviceId: 'otherdevice12345' }); await flush();
    expect(children).toHaveLength(2); children.forEach(child => child.reply()); await Promise.all([one, two]);
  });
});
