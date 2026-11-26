import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { LocalBridgeAdapter } from '../src/lib/local-bridge';

const light = { id: 'wiz.112233445566', name: 'Desk lamp', available: true, on: false };
const json = (data: unknown) => ({ ok: true, headers: { get: () => 'application/json' }, json: async () => data });
let adapter: LocalBridgeAdapter;
beforeEach(() => { vi.useFakeTimers(); vi.stubGlobal('fetch', vi.fn(async () => json({ lights: [light] }))); });
afterEach(() => { adapter?.disconnect(); vi.useRealTimers(); vi.unstubAllGlobals(); });

describe('local bridge recovery', () => {
  it('keeps retrying after failed polls and restores live inventory without replaying commands', async () => {
    const disconnected = vi.fn(), reconnected = vi.fn(), received = vi.fn();
    adapter = new LocalBridgeAdapter(disconnected, reconnected);
    await adapter.connect(); adapter.subscribe(received);
    vi.mocked(fetch).mockRejectedValue(new TypeError('Network unavailable'));
    await vi.advanceTimersByTimeAsync(12000);
    expect(fetch).toHaveBeenCalledTimes(4);
    expect(disconnected).toHaveBeenCalledOnce(); expect(reconnected).not.toHaveBeenCalled();

    const pendingDevices = [{ id: 'tuya.discovered' }];
    const discovery = { scanning: false, lastScanAt: '2026-10-30T14:00:00Z' };
    const google = { targets: [] };
    const restored = { ...light, on: true, deviceInfo: { ip: '192.168.1.21' } };
    vi.mocked(fetch).mockResolvedValue(json({ lights: [restored], pendingDevices, discovery, google }) as Response);
    await vi.advanceTimersByTimeAsync(4000);
    expect(received).toHaveBeenLastCalledWith([restored]); expect(reconnected).toHaveBeenCalledOnce();
    expect(adapter.getPendingDevices()).toEqual(pendingDevices);
    expect(adapter.getDiscovery()).toEqual(discovery); expect(adapter.getGoogle()).toEqual(google);
    expect(vi.mocked(fetch).mock.calls.every(([path, options]) => path === '/api/local/lights' && options?.method === 'GET')).toBe(true);

    vi.mocked(fetch).mockResolvedValueOnce(json({ light }) as Response);
    await adapter.update(light.id, { on: false });
    expect(fetch).toHaveBeenLastCalledWith(`/api/local/lights/${light.id}`, expect.objectContaining({ method: 'PATCH', body: '{"on":false}' }));
    vi.mocked(fetch).mockResolvedValue(json({ lights: [restored] }) as Response);
    await vi.advanceTimersByTimeAsync(4000); expect(reconnected).toHaveBeenCalledOnce();
    vi.mocked(fetch).mockRejectedValue(new TypeError('Second outage'));
    await vi.advanceTimersByTimeAsync(4000); expect(disconnected).toHaveBeenCalledTimes(2);
  });

  it('stops retries when the user leaves the local connection', async () => {
    adapter = new LocalBridgeAdapter(vi.fn(), vi.fn());
    await adapter.connect();
    vi.mocked(fetch).mockRejectedValue(new TypeError('Offline'));
    await vi.advanceTimersByTimeAsync(4000);
    adapter.disconnect(); const calls = vi.mocked(fetch).mock.calls.length;
    await vi.advanceTimersByTimeAsync(60000); expect(fetch).toHaveBeenCalledTimes(calls);
  });

  it('ignores an in-flight recovery after explicit disconnection', async () => {
    const reconnected = vi.fn(), received = vi.fn();
    adapter = new LocalBridgeAdapter(vi.fn(), reconnected);
    await adapter.connect(); adapter.subscribe(received);
    vi.mocked(fetch).mockRejectedValueOnce(new TypeError('Offline'));
    await vi.advanceTimersByTimeAsync(4000);
    let finish!: (value: Response) => void;
    vi.mocked(fetch).mockImplementationOnce(() => new Promise(resolve => { finish = resolve; }));
    await vi.advanceTimersByTimeAsync(4000);
    adapter.disconnect(); finish(json({ lights: [{ ...light, on: true }] }) as Response);
    await vi.advanceTimersByTimeAsync(0);
    expect(reconnected).not.toHaveBeenCalled(); expect(received).not.toHaveBeenCalled();
    const calls = vi.mocked(fetch).mock.calls.length;
    await vi.advanceTimersByTimeAsync(60000); expect(fetch).toHaveBeenCalledTimes(calls);
  });

  it('does not overwrite a newer command with an older poll result', async () => {
    const received = vi.fn();
    adapter = new LocalBridgeAdapter(vi.fn(), vi.fn());
    await adapter.connect(); adapter.subscribe(received);
    let finish!: (value: Response) => void;
    vi.mocked(fetch).mockImplementationOnce(() => new Promise(resolve => { finish = resolve; }));
    await vi.advanceTimersByTimeAsync(4000);
    const updated = { ...light, on: true };
    vi.mocked(fetch).mockResolvedValueOnce(json({ light: updated }) as Response);
    await adapter.update(light.id, { on: true });
    finish(json({ lights: [light] }) as Response); await vi.advanceTimersByTimeAsync(0);
    expect(received).toHaveBeenCalledOnce(); expect(received).toHaveBeenLastCalledWith([updated]);
  });

  it('discards a stale poll started during a write when it arrives after confirmation', async () => {
    adapter = new LocalBridgeAdapter(vi.fn());
    const received = vi.fn();
    await adapter.connect();
    adapter.subscribe(received);
    let finishCommand!: (value: Response) => void;
    let finishPoll!: (value: Response) => void;
    vi.mocked(fetch)
      .mockImplementationOnce(() => new Promise(resolve => { finishCommand = resolve; }))
      .mockImplementationOnce(() => new Promise(resolve => { finishPoll = resolve; }));
    const command = adapter.update(light.id, { on: true });
    await vi.advanceTimersByTimeAsync(4000);
    const updated = { ...light, on: true };
    finishCommand(json({ light: updated }) as Response);
    await command;
    finishPoll(json({ lights: [light] }) as Response);
    await vi.advanceTimersByTimeAsync(0);
    expect(received.mock.calls).toEqual([[[updated]]]);
  });
});
