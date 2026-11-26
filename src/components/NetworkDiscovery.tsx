import { LoaderCircle, Radar, ShieldCheck } from 'lucide-react';
import type { DiscoveryStatus } from '../lib/types';

export function NetworkDiscovery({ discovery, working, connected, pending, onScan, compact = false }: { discovery?: DiscoveryStatus; working: boolean; connected: number; pending: number; onScan: () => void; compact?: boolean }) {
  const scanning = working || discovery?.scanning;
  const warnings = discovery?.warnings.map(warning => <p className="discovery-warning" role="alert" key={warning}>{warning}</p>);
  if (compact) return <section className="network-discovery" aria-label="Home network discovery">
    <button className="setting-row" onClick={onScan} disabled={Boolean(scanning)}>
      <span>{scanning ? 'Scanning…' : 'Scan for lights'}</span>
      {scanning ? <LoaderCircle size={17} className="spin" aria-hidden="true" /> : <Radar size={17} aria-hidden="true" />}
    </button>
    {warnings}
  </section>;
  return <section className="network-discovery" aria-label="Home network discovery"><div className="discovery-title"><span className="discovery-icon">{scanning ? <LoaderCircle size={21} className="spin" /> : <Radar size={21} />}</span><div><h2>{scanning ? 'Scanning your home network…' : 'Add lights'}</h2></div><button className="button secondary" onClick={onScan} disabled={Boolean(scanning)}>{scanning ? <LoaderCircle size={15} className="spin" /> : <Radar size={15} />}{scanning ? 'Scanning…' : 'Scan for lights'}</button></div><div className="discovery-summary"><span><ShieldCheck size={14} />{connected} ready to control{pending ? ` · ${pending} ${pending === 1 ? 'device needs' : 'devices need'} access` : ''}</span>{discovery?.lastScanAt && <span>Last scan {new Date(discovery.lastScanAt).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' })}</span>}</div>{warnings}</section>;
}
