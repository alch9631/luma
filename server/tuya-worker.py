"""Private IPC worker: credentials arrive on stdin, never command arguments."""
import ipaddress
import json
import logging
import math
import sys
import time


def has_bulb_state(response):
    dps = response.get('dps') if isinstance(response, dict) else None
    if not isinstance(dps, dict):
        return False
    for power, mode, brightness in (('20', '21', '22'), ('1', '2', '3')):
        value = dps.get(brightness)
        if isinstance(dps.get(power), bool) and isinstance(dps.get(mode), str) and isinstance(value, (int, float)) and not isinstance(value, bool) and math.isfinite(value):
            return True
    return False


class BulbSession:
    def __init__(self, driver=None):
        self.driver = driver
        self.device = None
        self.identity = None
        self.snapshot = {}
        self.refresh_first = False

    def close(self):
        if self.device is not None:
            self.device.close()
        self.device = None
        self.snapshot = {}

    def connect(self, request):
        identity = tuple(request[key] for key in ('ip', 'deviceId', 'key', 'protocol'))
        if self.device is not None and self.identity == identity:
            return
        self.close()
        if identity != self.identity:
            self.refresh_first = str(request['protocol']) in ('3.4', '3.5')
        driver = self.driver
        if driver is None:
            import tinytuya
            driver = tinytuya.Device
        self.device = driver(request['deviceId'], request['ip'], request['key'], version=float(request['protocol']), connection_timeout=2, connection_retry_limit=1, connection_retry_delay=0.1, persist=True)
        self.identity = identity
        if self.refresh_first:
            self.device.disabledetect = True

    def merge(self, packet):
        if isinstance(packet, dict) and isinstance(packet.get('dps'), dict):
            self.snapshot.update(packet['dps'])
            return packet['dps']
        return {}

    def read_once(self, refresh, required=None):
        indexes = [20, 21, 22, 23, 24, 25, 26]
        if str(self.identity[-1]) == '3.4':
            indexes = [1, 2, 3, 4, 5] + indexes
        response = self.device.updatedps(indexes) if refresh else self.device.status()
        # A refresh can be preceded by an unsolicited notification. Require a
        # complete set of bulb fields observed during this read.
        observed = dict(self.merge(response))
        def complete():
            return has_bulb_state({'dps': observed}) and all(observed.get(key) == value for key, value in (required or {}).items())

        if (observed or response is None and getattr(self.device, 'socket', None) is not None) and not complete():
            for _ in range(4):
                if getattr(self.device, 'socket', True) is None:
                    break
                following = self.device.receive()
                observed.update(self.merge(following))
                if complete() or not following or (isinstance(following, dict) and 'Err' in following):
                    break
        code = str(response.get('Err', '')) if isinstance(response, dict) else ''
        return observed, code

    def read(self, request, required=None):
        modern34 = str(request['protocol']) == '3.4'
        reused = getattr(self.device, 'socket', None) is not None
        observed, code = self.read_once(self.refresh_first, required)
        if modern34 and reused and code != '914' and getattr(self.device, 'socket', None) is None:
            # Reconnect using the working query before testing compatibility.
            self.close()
            time.sleep(0.25)
            self.connect(request)
            observed, code = self.read_once(self.refresh_first, required)
        if not has_bulb_state({'dps': observed}) and code != '914' and (self.refresh_first or modern34):
            alternate = not self.refresh_first
            # Keep the negotiated socket when the firmware only rejected the query.
            if not modern34 or getattr(self.device, 'socket', None) is None:
                self.close()
                if modern34:
                    time.sleep(0.25)
                self.connect(request)
            self.device.disabledetect = alternate
            observed, code = self.read_once(alternate, required)
            if has_bulb_state({'dps': observed}):
                self.refresh_first = alternate
        if not has_bulb_state({'dps': observed}):
            return {'ok': False, 'code': 'authentication_failed' if code == '914' else 'connection_failed'}
        if required and any(observed.get(key) != value for key, value in required.items()):
            return {'ok': False, 'code': 'unconfirmed'}
        return {'ok': True, 'dps': dict(self.snapshot)}

    def write34(self, request):
        if getattr(self.device, 'socket', None) is None or not has_bulb_state({'dps': self.snapshot}):
            result = self.read(request)
            if not result['ok']:
                return result
        command = request['dps']
        # TinyTuya's synchronous write can resend after a timeout or retry DPs
        # individually. Send once on the live socket and verify via a read.
        self.device.set_socketRetryLimit(0)
        try:
            reply = self.device.set_multiple_values(command, nowait=True)
        finally:
            self.device.set_socketRetryLimit(1)
        if isinstance(reply, dict) and ('Error' in reply or 'Err' in reply):
            self.device.close()
            self.snapshot.clear()
            time.sleep(0.25)
        return self.read(request, required=command)

    def write(self, request):
        if str(request['protocol']) == '3.4':
            return self.write34(request)
        command = request['dps']
        had_state = has_bulb_state({'dps': self.snapshot})
        # Consume queued notifications before sending, so they cannot confirm
        # the new command. Timeouts leave persistent sockets open.
        if had_state and getattr(self.device, 'socket', None) is not None:
            self.device.set_socketTimeout(0.001)
            try:
                for _ in range(8):
                    packet = self.device.receive()
                    self.merge(packet)
                    if not packet:
                        break
            finally:
                self.device.set_socketTimeout(2)
        # Do not wait for echoes of unchanged fields the bulb may omit. Keep
        # explicit no-op commands so an old snapshot cannot fake an ACK.
        changed = {key: value for key, value in command.items() if self.snapshot.get(key) != value}
        if had_state and changed:
            command = changed
        reply = self.device.set_multiple_values(command)
        if isinstance(reply, dict) and ('Error' in reply or 'Err' in reply):
            return {'ok': False, 'code': 'authentication_failed' if str(reply.get('Err')) == '914' else 'connection_failed'}
        observed = dict(self.merge(reply))
        confirmed = lambda: all(observed.get(key) == value for key, value in command.items())
        if had_state and not confirmed():
            # Changed-DP notifications verify commands without a full refresh.
            self.device.set_socketTimeout(0.3)
            deadline = time.monotonic() + 0.35
            try:
                for _ in range(8):
                    if time.monotonic() >= deadline:
                        break
                    packet = self.device.receive()
                    observed.update(self.merge(packet))
                    if confirmed() or not packet:
                        break
            finally:
                self.device.set_socketTimeout(2)
        if had_state and confirmed():
            return {'ok': True, 'dps': dict(self.snapshot)}
        result = self.read(request)
        # A complete old snapshot does not confirm that the change applied.
        if result['ok'] and any(result['dps'].get(key) != value for key, value in command.items()):
            return {'ok': False, 'code': 'connection_failed'}
        return result

    def run(self, request):
        try:
            address = ipaddress.IPv4Address(request['ip'])
            if not (str(address).startswith('192.168.') or str(address).startswith('10.') or 172 * 2**24 + 16 * 2**16 <= int(address) < 172 * 2**24 + 32 * 2**16):
                return {'ok': False, 'code': 'invalid_config'}
            if request.get('action') not in ('read', 'write') or str(request.get('protocol')) not in ('3.1', '3.2', '3.3', '3.4', '3.5'):
                return {'ok': False, 'code': 'invalid_config'}
            if not isinstance(request.get('key'), str) or len(request['key'].encode()) != 16:
                return {'ok': False, 'code': 'invalid_config'}
            if request['action'] == 'write':
                command = request.get('dps')
                if not isinstance(command, dict) or not command or not set(command).issubset({'1', '2', '3', '4', '5', '20', '21', '22', '23', '24'}):
                    return {'ok': False, 'code': 'invalid_config'}
            self.connect(request)
            result = self.write(request) if request['action'] == 'write' else self.read(request)
            if not result['ok'] and result['code'] != 'unconfirmed':
                self.close()
            return result
        except ImportError:
            self.close()
            return {'ok': False, 'code': 'runtime_unavailable'}
        except Exception:
            self.close()
            # Raw exceptions and driver payloads may contain credentials.
            return {'ok': False, 'code': 'connection_failed'}


def run(request, driver=None):
    session = BulbSession(driver)
    try:
        return session.run(request)
    finally:
        session.close()


def serve(stream, output, session):
    try:
        while True:
            raw = stream.readline(8193)
            if not raw:
                break
            try:
                result = session.run(json.loads(raw)) if len(raw) <= 8192 else {'ok': False, 'code': 'invalid_config'}
            except Exception:
                result = {'ok': False, 'code': 'invalid_config'}
            output.write(json.dumps(result, separators=(',', ':')) + '\n')
            output.flush()
            if len(raw) > 8192:
                break
    finally:
        session.close()


if __name__ == '__main__':
    logging.disable(logging.CRITICAL)
    if '--persistent' in sys.argv:
        serve(sys.stdin.buffer, sys.stdout, BulbSession())
    else:
        try:
            raw = sys.stdin.buffer.read(8193)
            result = run(json.loads(raw)) if len(raw) <= 8192 else {'ok': False, 'code': 'invalid_config'}
        except Exception:
            result = {'ok': False, 'code': 'invalid_config'}
        print(json.dumps(result, separators=(',', ':')))
