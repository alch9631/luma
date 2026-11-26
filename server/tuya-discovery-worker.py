"""Read-only Tuya discovery announcements, scoped to the supplied home LANs."""
import contextlib
from datetime import datetime, timezone
import io
import ipaddress
import json
import logging
import re
import sys

PRIVATE_RANGES = tuple(ipaddress.IPv4Network(value) for value in ('10.0.0.0/8', '172.16.0.0/12', '192.168.0.0/16'))


def private_ip(value):
    try:
        address = ipaddress.IPv4Address(value)
        return address if any(address in network for network in PRIVATE_RANGES) else None
    except (ValueError, TypeError):
        return None


def lan_interfaces(rows):
    result = []
    for row in rows[:8] if isinstance(rows, list) else []:
        if not isinstance(row, dict) or not private_ip(row.get('address')):
            continue
        try:
            network = ipaddress.IPv4Network(row['address'] + '/' + row['netmask'], strict=False)
            if network.prefixlen < 8 or network.prefixlen > 30:
                continue
            result.append({'address': row['address'], 'netmask': row['netmask'], 'broadcast': str(network.broadcast_address)})
        except (ValueError, TypeError, KeyError):
            continue
    return result


def scan_lan(interfaces, **options):
    import tinytuya
    from tinytuya import scanner
    # Discovery must not load a separate application's credential cache or send
    # broadcasts over VPN/container interfaces. This worker is a private process.
    original_interfaces = scanner.get_ip_to_broadcast
    original_loader = tinytuya.load_devicefile
    scanner.get_ip_to_broadcast = lambda: {row['broadcast']: row['address'] for row in interfaces}
    tinytuya.load_devicefile = lambda *args, **kwargs: []
    try:
        rows = scanner.devices(**options)
        # TinyTuya overwrites a broadcast's MAC using its credential cache, then
        # guesses it from a 20-character device ID when that cache is empty.
        # Neither is a MAC observed on this network. Keep it unknown so a saved
        # inventory's real MAC is not replaced by this library heuristic.
        def observed_fields(row):
            return {key: value for key, value in row.items() if key != 'mac'} if isinstance(row, dict) else row
        if isinstance(rows, dict):
            return {device_id: observed_fields(row) for device_id, row in rows.items()}
        if isinstance(rows, list):
            return [observed_fields(row) for row in rows]
        return rows
    finally:
        scanner.get_ip_to_broadcast = original_interfaces
        tinytuya.load_devicefile = original_loader


def sanitize(rows, interfaces, observed_at):
    networks = [ipaddress.IPv4Network(row['address'] + '/' + row['netmask'], strict=False) for row in interfaces]
    found = {}
    entries = list(rows.items())[:200] if isinstance(rows, dict) else enumerate(rows[:200]) if isinstance(rows, list) else []
    for map_id, row in entries:
        if not isinstance(row, dict):
            continue
        address = private_ip(row.get('ip'))
        if not address or not any(address in network and address not in (network.network_address, network.broadcast_address) for network in networks):
            continue
        supplied_ids = [row.get(field) for field in ('gwId', 'id', 'deviceId') if row.get(field)]
        if not supplied_ids and isinstance(map_id, str):
            supplied_ids = [map_id]
        if not supplied_ids or any(not isinstance(value, str) or not re.fullmatch(r'[A-Za-z0-9_-]{8,64}', value) for value in supplied_ids) or len(set(supplied_ids)) != 1:
            continue
        device_id = supplied_ids[0]
        protocol = str(row.get('version', row.get('protocol', '')))
        if protocol not in ('3.1', '3.2', '3.3', '3.4', '3.5'):
            continue
        mac = re.sub(r'[:-]', '', str(row.get('mac') or '')).lower()
        if not re.fullmatch(r'[a-f0-9]{12}', mac) or mac in ('000000000000', 'ffffffffffff'):
            mac = ''
        product = row.get('productKey', row.get('productId'))
        product = product.strip()[:64] if isinstance(product, str) and product.strip() else None
        found[device_id] = {'id': 'tuya.' + device_id, 'deviceId': device_id, 'ip': str(address), 'mac': mac,
                            'productId': product, 'protocol': protocol, 'observedAt': observed_at,
                            'name': 'Tuya device', 'ecosystem': 'Tuya', 'port': 6668, 'status': 'needs_key',
                            'brand': None, 'model': None, 'currentState': None, 'source': 'lan',
                            'reachable': True, 'lastSeen': observed_at}
    return list(found.values())


def run(request, scan=scan_lan, now=None):
    try:
        interfaces = lan_interfaces(request.get('interfaces')) if isinstance(request, dict) else []
        if not interfaces:
            return {'ok': True, 'devices': []}
        duration = request.get('duration', 4000)
        if not isinstance(duration, (int, float)) or isinstance(duration, bool) or not 1000 <= duration <= 5000:
            return {'ok': False, 'code': 'invalid_config'}
        # No TCP probes, state polling, command writes, or authentication guesses.
        with contextlib.redirect_stdout(io.StringIO()):
            rows = scan(interfaces=interfaces, verbose=False, scantime=duration / 1000,
                        color=False, poll=False, forcescan=False, byID=True,
                        show_timer=False, discover=True)
        observed_at = now or datetime.now(timezone.utc).isoformat(timespec='milliseconds').replace('+00:00', 'Z')
        return {'ok': True, 'devices': sanitize(rows, interfaces, observed_at)}
    except ImportError:
        return {'ok': False, 'code': 'runtime_unavailable'}
    except Exception:
        return {'ok': False, 'code': 'discovery_failed'}


if __name__ == '__main__':
    logging.disable(logging.CRITICAL)
    try:
        raw = sys.stdin.buffer.read(8193)
        result = run(json.loads(raw)) if len(raw) <= 8192 else {'ok': False, 'code': 'invalid_config'}
    except Exception:
        result = {'ok': False, 'code': 'invalid_config'}
    print(json.dumps(result, separators=(',', ':')))
