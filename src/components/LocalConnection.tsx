import { useState } from 'react';
import type { FormEvent } from 'react';
import { ArrowRight, Check, Link2, LoaderCircle, Smartphone, Wifi } from 'lucide-react';
import { localRequest } from '../lib/local-bridge';
import type { LocalStatus } from '../lib/local-bridge';
import { Modal } from './Controls';

export function LocalConnection({ local, connected, onConnect, onPairPhone }: { local: LocalStatus | null; connected: boolean; onConnect: () => Promise<void>; onPairPhone: () => void }) {
  const [code, setCode] = useState('');
  const [error, setError] = useState('');
  const [working, setWorking] = useState(false);
  async function connect(event?: FormEvent) {
    event?.preventDefault(); setWorking(true); setError('');
    try { if (local && !local.paired) { await localRequest('pair', 'POST', { code }); setCode(''); } await onConnect(); }
    catch (e) { setError(e instanceof Error ? e.message : 'Could not connect to your home lights.'); }
    finally { setWorking(false); }
  }
  return <section className="local-connection"><div className="local-connection-heading"><span className="integration-icon"><Wifi size={24} /></span><div><strong>Home server</strong>{!connected && <p>{local ? local.paired ? 'Ready to connect.' : 'Pair this browser to control your lights.' : 'Open your local Luma panel to connect.'}</p>}</div>{connected && <Check size={17} />}</div>
    {local ? <>
      {!local.paired ? <form className="connection-form" onSubmit={event => void connect(event)}><p className="field-help">Your saved lights will appear after sign-in. For direct Tailscale access, use the same account as your home server and reload. You can also enter a pairing code.</p><label>Code from the home server panel<input inputMode="numeric" pattern="[0-9]{8}" minLength={8} maxLength={8} placeholder="8-digit pairing code" value={code} onChange={event => setCode(event.target.value.replace(/\D/g, ''))} required /></label><button className="button dark full-width" type="submit" disabled={working || code.length !== 8}>{working ? <LoaderCircle size={16} className="spin" /> : <Link2 size={16} />}Pair & connect</button></form> : <div className="local-connect-actions"><button className="button dark" disabled={working} onClick={() => void connect()}>{working ? <LoaderCircle size={16} className="spin" /> : <Wifi size={16} />}{connected ? 'Scan for lights' : 'Connect home lights'}</button>{local.localMac && <button className="text-button" onClick={onPairPhone}><Smartphone size={16} />Pair iPhone</button>}</div>}
    </> : <><p className="local-instructions">Open Luma on your home server to connect local lights.</p><a className="button secondary" href="http://localhost:5174/" target="_blank" rel="noreferrer">Open local panel<ArrowRight size={15} /></a></>}
    {error && <p className="form-error" role="alert">{error}</p>}
  </section>;
}
export function PairPhoneDialog({ onClose }: { onClose: () => void }) {
  const [pairing, setPairing] = useState<{ code: string; expiresAt: number; phoneUrls: string[] } | null>(null);
  const [error, setError] = useState(''); const [busy, setBusy] = useState(false);
  async function generate() {
    setBusy(true); setError('');
    try { setPairing(await localRequest('pairing-code', 'POST', {})); } catch (e) { setError(e instanceof Error ? e.message : 'Could not create a pairing code.'); } finally { setBusy(false); }
  }
  return <Modal title="Pair another device" subtitle="Open Luma on the other device and enter the code." onClose={onClose}>{pairing ? <div className="pairing-details"><div className="pairing-code" aria-label="Pairing code">{pairing.code}</div><p>One use · Expires in 5 minutes</p>{pairing.phoneUrls.map(url => <a key={url} href={url}>{url}</a>)}</div> : null}{error && <p className="form-error" role="alert">{error}</p>}<button className="button dark full-width" onClick={() => void generate()} disabled={busy}>{busy ? <LoaderCircle size={16} className="spin" /> : <Smartphone size={16} />}{pairing ? 'Generate a new code' : 'Generate pairing code'}</button></Modal>;
}
