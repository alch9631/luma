import { ChevronRight, LoaderCircle, Radar, Wifi } from 'lucide-react';

export function DirectWiFiConnection({ connected, pending, scanning, error, warnings, onPending, onScan }: {
  connected?: number; pending: number; scanning: boolean; error: string; warnings: string[]; onPending: () => void; onScan: () => void;
}) {
  return <section className="local-connection">
    <div className="info-box"><Wifi size={21} /><p>Connect this iPhone and your lights to the same home Wi-Fi. Luma finds and controls compatible lights directly.</p></div>
    <p className="field-help">Allow Local Network access when iOS asks. Enable local communication in the WiZ app. Tuya and Fitop lights need their device key once before control.</p>
    {connected !== undefined && <p role="status" className="wifi-scan-status">{connected === 0 ? 'No lights connected' : `${connected} ${connected === 1 ? 'light' : 'lights'} connected`}</p>}
    {error && <p className="form-error" role="alert">{error}</p>}
    {warnings.map(warning => <p className="discovery-warning" role="alert" key={warning}>{warning}</p>)}
    <button className="button dark full-width" disabled={scanning} onClick={onScan}>{scanning ? <LoaderCircle size={17} className="spin" /> : <Radar size={17} />}{scanning ? 'Scanning your Wi-Fi…' : 'Scan for lights'}</button>
    {pending > 0 && <button className="text-button" onClick={onPending}>{pending === 1 ? '1 light ready to connect' : `${pending} lights ready to connect`}<ChevronRight size={16} /></button>}
  </section>;
}
