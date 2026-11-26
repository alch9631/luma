import { useState } from 'react';
import type { FormEvent } from 'react';
import { Check, Link2, LoaderCircle, Wifi } from 'lucide-react';
import { getNativeBridgeOrigin } from '../lib/native-bridge';

export function NativeBridgeConnection({ connected, onConnect }: { connected: boolean; onConnect: (address: string, code: string) => Promise<void> }) {
  const [address, setAddress] = useState(getNativeBridgeOrigin);
  const [code, setCode] = useState('');
  const [error, setError] = useState('');
  const [working, setWorking] = useState(false);
  async function submit(event: FormEvent) {
    event.preventDefault(); setWorking(true); setError('');
    const pairingCode = code; setCode('');
    try { await onConnect(address, pairingCode); }
    catch (e) { setError(e instanceof Error ? e.message : 'Could not connect to your home server.'); }
    finally { setWorking(false); }
  }
  return <section className="local-connection">
    <div className="local-connection-heading"><span className="integration-icon"><Wifi size={24} /></span><div><strong>Your home server</strong><p>Connect to the Luma bridge on your Mac or Raspberry Pi. Your Wi-Fi password is not needed.</p></div>{connected && <Check size={17} />}</div>
    <form className="connection-form" onSubmit={event => void submit(event)}>
      <label>Home server address<input type="url" value={address} onChange={event => setAddress(event.target.value)} placeholder="http://192.168.1.20:5174" autoComplete="url" autoCapitalize="none" spellCheck={false} required disabled={working} /></label>
      <p className="field-help">Enter the full Luma server address, including http:// or https:// and its port. Copy it from your server’s panel. For a Tailscale address, enable Tailscale on this iPhone using your home server’s account.</p>
      <label>Pairing code<input inputMode="numeric" pattern="[0-9]{8}" minLength={8} maxLength={8} placeholder="8-digit code, if needed" value={code} onChange={event => setCode(event.target.value.replace(/\D/g, ''))} autoComplete="off" disabled={working} /></label>
      <p className="field-help">For home Wi-Fi access, generate this code in the server’s Luma panel: Connections → Pair iPhone → Generate pairing code. Already paired devices and the approved Tailscale owner can leave it blank.</p>
      {error && <p className="form-error" role="alert">{error}</p>}
      <button className="button dark full-width" type="submit" disabled={working || !address.trim() || (code.length > 0 && code.length !== 8)}>{working ? <LoaderCircle size={16} className="spin" /> : <Link2 size={16} />}{working ? 'Connecting to your home…' : 'Connect home server'}</button>
    </form>
  </section>;
}
