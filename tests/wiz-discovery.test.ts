import { EventEmitter } from 'node:events';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { discoverWiz } from '../server/wiz.mjs';

const interfaces = [{ address: '192.168.1.10', netmask: '255.255.255.0', broadcast: '192.168.1.255' }];
class Socket extends EventEmitter {
  bind = vi.fn((_port, _address, callback) => callback());
  setBroadcast = vi.fn();
  send = vi.fn((_packet, _port, _address, callback) => callback?.());
  close = vi.fn();
}
beforeEach(() => vi.useFakeTimers());
afterEach(() => vi.useRealTimers());
describe('WiZ discovery connection diagnostics', () => {
  it('reports missing local-network permission instead of a successful empty scan', async () => {
    const socket = new Socket();
    const pending = discoverWiz({ interfaces, createSocket: () => socket });
    const failed = expect(pending).rejects.toThrow('local-network access');
    socket.emit('error', new Error('EACCES'));
    await failed;
    expect(socket.close).toHaveBeenCalledOnce(); expect(vi.getTimerCount()).toBe(0);
  });
  it('reports broadcast failures and releases the scan timer', async () => {
    const socket = new Socket(); socket.send.mockImplementation((_packet, _port, _address, callback) => callback(new Error('EHOSTUNREACH')));
    await expect(discoverWiz({ interfaces, createSocket: () => socket })).rejects.toThrow('local-network access');
    expect(socket.send).toHaveBeenCalledOnce(); expect(socket.close).toHaveBeenCalledOnce(); expect(vi.getTimerCount()).toBe(0);
  });
  it('keeps discovery working on another interface when one interface fails', async () => {
    const sockets = [new Socket(), new Socket()]; let next = 0;
    const pending = discoverWiz({ interfaces: [...interfaces, { ...interfaces[0], address: '192.168.2.10', broadcast: '192.168.2.255' }], createSocket: () => sockets[next++] });
    sockets[0].emit('error', new Error('ENETUNREACH'));
    sockets[1].emit('message', Buffer.from(JSON.stringify({ method: 'getPilot', result: { mac: '112233445566', state: false } })), { address: '192.168.2.30', port: 38899 });
    await vi.advanceTimersByTimeAsync(3500);
    expect(await pending).toMatchObject([{ id: 'wiz.112233445566', ip: '192.168.2.30', pilot: { state: false } }]);
    expect(sockets.every(socket => socket.send.mock.calls.every(([packet]) => ['getPilot', 'getSystemConfig'].includes(JSON.parse(packet).method)))).toBe(true);
    expect(vi.getTimerCount()).toBe(0);
  });
});
