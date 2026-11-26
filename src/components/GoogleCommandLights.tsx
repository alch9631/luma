import { useState } from 'react';
import { Cloud, LoaderCircle, Power, Settings2, Sun } from 'lucide-react';
import { localRequest } from '../lib/local-bridge';
import type { GoogleAction, GoogleCommandResult, GoogleStatus, GoogleTarget } from '../lib/types';

export function GoogleCommandLights({ google, canConfigure, onManage }: { google?: GoogleStatus; canConfigure: boolean; onManage: (id?: string) => void }) {
  if (!google || (!google.targets.length && !google.configured)) return null;
  return <section className="google-lights-section"><div className="section-heading"><h2>Through Google<span className="total-badge">{google.targets.length}</span></h2>{canConfigure && <button className="text-button" onClick={() => onManage()}><Settings2 size={15} />Google account</button>}</div><p className="google-lights-note">Send commands to your existing Google Home lights. Their live state is unavailable here. Scenes and whole-home controls apply to the local lights above.</p><div className="pending-devices-grid">{google.targets.map(target => <GoogleCommandCard key={target.id} target={target} authorized={google.authorized} canConfigure={canConfigure} onManage={() => onManage(target.id)} />)}</div></section>;
}
function GoogleCommandCard({ target, authorized, canConfigure, onManage }: { target: GoogleTarget; authorized: boolean; canConfigure: boolean; onManage: () => void }) {
  const [busy, setBusy] = useState(false), [error, setError] = useState('');
  const [response, setResponse] = useState<GoogleCommandResult | null>(null);
  async function send(action: GoogleAction) {
    setBusy(true); setError(''); setResponse(null);
    try { setResponse(await localRequest<GoogleCommandResult>(`google/lights/${encodeURIComponent(target.id)}/command`, 'POST', action)); }
    catch (e) { setError(e instanceof Error ? e.message : 'Google did not complete the command.'); }
    finally { setBusy(false); }
  }
  return <article className="google-command-card"><div className="google-card-heading"><span className="google-cloud-icon"><Cloud size={24} /></span><div><h3>{target.displayName}</h3><p>{authorized ? 'Google commands · Live state unavailable' : 'Google sign-in required'}</p></div>{canConfigure && <button className="icon-button" aria-label={`Configure Google control for ${target.name}`} onClick={onManage}><Settings2 size={16} /></button>}</div>
    {!authorized && canConfigure && <button className="button secondary full-width" onClick={onManage}>Set up Google connection</button>}
    <div className="google-power-actions"><button className="button dark" disabled={busy || !authorized} onClick={() => void send({ action: 'on' })}><Power size={16} />On</button><button className="button secondary" disabled={busy || !authorized} onClick={() => void send({ action: 'off' })}><Power size={16} />Off</button></div>
    <div className="google-presets"><span><Sun size={14} />Set brightness</span><div>{[25, 50, 100].map(value => <button className="button secondary" key={value} disabled={busy || !authorized} onClick={() => void send({ action: 'brightness', value })}>{value}%</button>)}</div></div>
    <div className="google-color-presets">{[['warm', 'Warm white'], ['cool', 'Cool white'], ['red', 'Red'], ['blue', 'Blue']].map(([value, label]) => <button className="text-button" key={value} disabled={busy || !authorized} onClick={() => void send({ action: 'color', value })}>{label}</button>)}</div>
    {busy && <p className="google-command-result" role="status"><LoaderCircle size={14} className="spin" />Sending to Google…</p>}
    {response && <div className="google-command-result" role="status"><p>{response.message || 'Command submitted to Google. Check the bulb or play Google’s reply to confirm the result.'}</p>{response.audio && <audio controls preload="none" aria-label="Google’s spoken reply" src={`data:audio/mpeg;base64,${response.audio}`} />}</div>}
    {error && <p className="form-error" role="alert">{error}</p>}
  </article>;
}
