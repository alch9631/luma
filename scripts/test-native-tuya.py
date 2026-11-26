"""Exercise the native TCP implementation against an independent TinyTuya peer.

Uses only loopback, fixture credentials, and simulated bulbs. Requires the
optional development dependency tinytuya==1.20.0; no Python ships in the app.
"""
import hashlib
import hmac
import json
from pathlib import Path
import runpy
import socket
import struct
import subprocess
import sys
import threading
import time

import tinytuya
from tinytuya.core.crypto_helper import AESCipher
from tinytuya.core.message_helper import TuyaMessage, pack_message, unpack_message

KEY = b'0123456789abcdef'
NO_HEADER = {3, 4, 5, 9, 10, 16, 18, 64}


def receive_exact(peer, size):
    data = b''
    while len(data) < size:
        part = peer.recv(size - len(data))
        if not part:
            raise EOFError('Native client closed its session')
        data += part
    return data


def receive(peer, key, version):
    prefix = receive_exact(peer, 4)
    modern = prefix == b'\0\0f\x99'
    header = prefix + receive_exact(peer, 14 if modern else 12)
    length = struct.unpack('>I', header[14:18] if modern else header[12:16])[0]
    assert length <= 65536
    packet = header + receive_exact(peer, length + (4 if modern else 0))
    message = unpack_message(packet, hmac_key=key if version in ('3.4', '3.5') else None, no_retcode=True)
    assert message.crc_good, 'Client checksum/tag was invalid'
    payload = message.payload
    if version == '3.4':
        payload = AESCipher(key).decrypt(payload, False, decode_text=False)
    if version in ('3.2', '3.3'):
        if payload.startswith(version.encode()):
            payload = payload[15:]
        payload = AESCipher(key).decrypt(payload, False, decode_text=False)
    elif version == '3.1' and payload.startswith(b'3.1'):
        signature, encrypted = payload[3:19], payload[19:]
        digest = hashlib.md5(b'data=' + encrypted + b'||lpv=3.1||' + key).hexdigest()[8:24].encode()
        assert signature == digest
        payload = AESCipher(key).decrypt(encrypted, decode_text=False)
    if version in ('3.4', '3.5') and payload.startswith(version.encode()):
        payload = payload[15:]
    return message.cmd, payload


def respond(peer, command, payload, key, version, sequence=1, retcode=0):
    if payload and command not in NO_HEADER and version != '3.1':
        payload = version.encode() + b'\0' * 12 + payload
    if version == '3.4' or version in ('3.2', '3.3') and payload:
        if version in ('3.2', '3.3') and payload.startswith(version.encode()):
            payload = payload[:15] + AESCipher(key).encrypt(payload[15:], False)
        else:
            payload = AESCipher(key).encrypt(payload, False)
    if version == '3.5':
        packet = pack_message(TuyaMessage(sequence, command, 0, payload, 0, True, 0x6699, True), hmac_key=key)
    else:
        packet = pack_message(TuyaMessage(sequence, command, 0, struct.pack('>I', retcode) + payload, 0, True, 0x55AA, False), hmac_key=key if version == '3.4' else None)
    # Partial header/body writes verify that the client handles TCP framing.
    for part in (packet[:5], packet[5:17], packet[17:]):
        peer.sendall(part)


def negotiate(peer, version, reject=False):
    command, local = receive(peer, KEY, version)
    assert command == 3 and len(local) == 16
    remote = b'fixture-remote!!'
    signature = hmac.new(KEY, local, hashlib.sha256).digest()
    if reject:
        signature = bytes([signature[0] ^ 1]) + signature[1:]
    respond(peer, 4, remote + signature, KEY, version)
    if reject:
        assert not peer.recv(1), 'Client continued after an invalid handshake'
        return None
    command, proof = receive(peer, KEY, version)
    assert command == 5 and proof == hmac.new(KEY, remote, hashlib.sha256).digest()
    combined = bytes(a ^ b for a, b in zip(local, remote))
    if version == '3.4':
        return AESCipher(KEY).encrypt(combined, False, pad=False)
    return AESCipher(KEY).encrypt(combined, False, pad=False, iv=local[:12])[12:28]


def case(binary, version, reject=False, variant='standard'):
    errors = []
    commands = []
    with socket.socket() as listener:
        listener.bind(('127.0.0.1', 0))
        listener.listen(1)
        listener.settimeout(12)
        port = listener.getsockname()[1]

        def serve():
            try:
                with listener.accept()[0] as peer:
                    peer.settimeout(10)
                    key = KEY
                    if version in ('3.4', '3.5'):
                        key = negotiate(peer, version, reject)
                        if reject:
                            return
                    legacy = variant == 'legacy-refresh'
                    state = {'1': False, '2': 'white', '3': 128, '4': 100, '5': 'ff00000000ffff'} if legacy else {'20': False, '21': 'white', '22': 500, '23': 400, '24': '000003e803e8'}
                    command, body = receive(peer, key, version)
                    expected_first_read = 18 if variant == 'refresh-only' else 16 if version in ('3.4', '3.5') else 13 if version == '3.2' else 10
                    assert command == expected_first_read
                    commands.append(command)
                    if variant == 'delayed-state':
                        time.sleep(3.25)
                    if variant == 'device22':
                        respond(peer, 10, b'json obj data unvalid', key, version)
                        command, body = receive(peer, key, version)
                        assert command == 13 and all(str(dp) in json.loads(body)['dps'] for dp in (1, 2, 3, 20, 21, 22))
                        commands.append(command)
                    if variant in ('legacy-refresh', 'partial-refresh'):
                        respond(peer, command, b'', key, version)
                        command, body = receive(peer, key, version)
                        assert command == 18
                        assert all(dp in json.loads(body)['dpId'] for dp in (1, 2, 3, 20, 21, 22))
                        commands.append(command)
                        if variant == 'partial-refresh':
                            respond(peer, 8, json.dumps({'data': {'dps': {'20': False}}}).encode(), key, version)
                    respond(peer, 8, json.dumps({'dps': state}, separators=(',', ':')).encode(), key, version)
                    command, body = receive(peer, key, version)
                    assert command == (13 if version in ('3.4', '3.5') else 7)
                    request = json.loads(body)
                    dps = request['data']['dps'] if version in ('3.4', '3.5') else request['dps']
                    assert dps == {'1' if legacy else '20': True}, 'Unexpected lamp changes'
                    commands.append(command)
                    state.update(dps)
                    respond(peer, command, b'', key, version)
                    command, body = receive(peer, key, version)
                    expected_read = 18 if variant in ('legacy-refresh', 'partial-refresh', 'refresh-only') else 13 if variant == 'device22' else commands[0]
                    assert command == expected_read, 'Client did not reuse the working state query to verify the write'
                    commands.append(command)
                    respond(peer, 8, json.dumps({'dps': state}, separators=(',', ':')).encode(), key, version)
            except Exception as error:
                errors.append(error)

        worker = threading.Thread(target=serve, daemon=True)
        worker.start()
        mode = 'reject' if reject else 'refresh-only' if variant == 'refresh-only' else 'valid'
        result = subprocess.run([binary, '--tuya-session', version, str(port), mode], timeout=15, check=False)
        worker.join(timeout=2)
        assert not worker.is_alive(), 'Fixture peer did not finish'
        if errors:
            raise errors[0]
        assert result.returncode == 0, f'Native session failed for {version}'
        if not reject:
            assert len(commands) == (4 if variant in ('device22', 'legacy-refresh', 'partial-refresh') else 3), commands
        outcome = 'rejected invalid authentication without commands' if reject else 'verified read, one power command, and state confirmation'
        print(f'Tuya {version} {variant}: {outcome}.')


def persistent_case(binary, variant):
    version = '3.4'
    state = {'20': False, '21': 'white', '22': 500, '24': '000003e803e8'}
    errors = []
    with socket.socket() as listener:
        listener.bind(('127.0.0.1', 0))
        listener.listen(1)
        listener.settimeout(12)
        port = listener.getsockname()[1]

        def accept():
            peer = listener.accept()[0]
            peer.settimeout(10)
            return peer

        def status(peer, key, expected):
            command, _ = receive(peer, key, version)
            assert command == expected, (command, expected)
            notify(peer, key, state)

        def notify(peer, key, values):
            respond(peer, 8, json.dumps({'dps': values}).encode(), key, version)

        def write(peer, key, expected=None):
            if expected is None:
                expected = {'20': True}
            command, body = receive(peer, key, version)
            assert command == 13
            assert json.loads(body)['data']['dps'] == expected

        def serve():
            try:
                if variant == 'drop':
                    with accept() as peer:
                        status(peer, negotiate(peer, version), 18)
                    with accept() as peer:
                        key = negotiate(peer, version)
                        status(peer, key, 18)
                        write(peer, key)
                        state['20'] = True
                    with accept() as peer:
                        status(peer, negotiate(peer, version), 18)
                        assert not peer.recv(1), 'Client replayed the write after reconnecting'
                    return
                with accept() as peer:
                    key = negotiate(peer, version)
                    query = 18
                    if variant == 'status-only':
                        assert receive(peer, key, version)[0] == 18
                        respond(peer, 18, b'', key, version, retcode=1)
                        query = 16
                    status(peer, key, query)
                    status(peer, key, query)
                    write(peer, key)
                    if variant == 'rapid':
                        # An older partial notification stalls a client waiting
                        # for a matching update instead of requesting status.
                        notify(peer, key, {'20': False})
                        status(peer, key, query)
                        state['20'] = True
                        notify(peer, key, {'20': True})
                        status(peer, key, query)
                        write(peer, key, {'20': False})
                        state['20'] = False
                        notify(peer, key, {'20': False})
                        status(peer, key, query)
                        write(peer, key)
                        state['20'] = True
                        status(peer, key, query)
                        status(peer, key, query)
                        write(peer, key, {'20': True, '21': 'colour', '24': '00f003e801f4'})
                        state.update({'21': 'color', '24': '00F003E801F4'})
                        notify(peer, key, {'21': 'color'})
                        notify(peer, key, {'24': state['24']})
                        status(peer, key, query)
                        write(peer, key, {'20': True, '21': 'colour', '24': '000003e801f4'})
                        respond(peer, 13, b'', key, version)
                        status(peer, key, query)
                        status(peer, key, query)
                        write(peer, key, {'20': False})
                        notify(peer, key, {'20': False})
                        return
                    state['20'] = True
                    respond(peer, 13, b'', key, version)
                    status(peer, key, query)
            except Exception as error:
                errors.append(error)

        thread = threading.Thread(target=serve, daemon=True)
        thread.start()
        result = subprocess.run([binary, '--tuya-persistent', str(port), variant], timeout=4 if variant == 'rapid' else 20, check=False)
        thread.join(timeout=2)
        if errors:
            raise errors[0]
        assert not thread.is_alive() and result.returncode == 0, f'Persistent session failed: {variant}'
        print(f'Tuya {version} persistent {variant}: passed.')


def bridge_drop_case():
    version = '3.4'
    state = {'20': False, '21': 'white', '22': 500}
    errors = []
    with socket.socket() as listener:
        listener.bind(('127.0.0.1', 0))
        listener.listen(1)
        listener.settimeout(12)
        port = listener.getsockname()[1]

        def serve():
            try:
                for expected_on in (False, True):
                    with listener.accept()[0] as peer:
                        peer.settimeout(6)
                        key = negotiate(peer, version)
                        assert receive(peer, key, version)[0] == 18, 'Bridge lost the working read method'
                        assert state['20'] == expected_on
                        respond(peer, 8, json.dumps({'dps': state}).encode(), key, version)
                        if expected_on:
                            assert not peer.recv(1), 'Bridge replayed the write after reconnecting'
                        else:
                            command, payload = receive(peer, key, version)
                            assert command == 13 and json.loads(payload)['data']['dps'] == {'20': True}
                            state['20'] = True
                            # Drop the old session before the write acknowledgement.
            except Exception as error:
                errors.append(error)

        def driver(device_id, address, local_key, **settings):
            return tinytuya.Device(device_id, address='127.0.0.1', local_key=local_key, port=port, **settings)

        thread = threading.Thread(target=serve, daemon=True)
        thread.start()
        worker = runpy.run_path(str(Path(__file__).resolve().parents[1] / 'server' / 'tuya-worker.py'))
        session = worker['BulbSession'](driver)
        request = {'ip': '192.168.1.30', 'deviceId': 'testdevice12345', 'key': KEY.decode(), 'protocol': version, 'action': 'read'}
        try:
            first = session.run(request)
            second = session.run({**request, 'action': 'write', 'dps': {'20': True}})
        finally:
            session.close()
        thread.join(timeout=2)
        if errors:
            raise errors[0]
        assert not thread.is_alive() and first['ok'] and second['ok'] and second['dps']['20'] is True, (first, second)
        print('Tuya 3.4 bridge: verified a command after the socket dropped, with one transmission.')


if __name__ == '__main__':
    for protocol in ('3.1', '3.2', '3.3', '3.4', '3.5'):
        case(sys.argv[1], protocol)
    for protocol in ('3.4', '3.5'):
        case(sys.argv[1], protocol, reject=True)
    case(sys.argv[1], '3.3', variant='device22')
    case(sys.argv[1], '3.4', variant='legacy-refresh')
    case(sys.argv[1], '3.5', variant='partial-refresh')
    case(sys.argv[1], '3.4', variant='delayed-state')
    case(sys.argv[1], '3.4', variant='refresh-only')
    for variant in ('reuse', 'status-only', 'drop', 'rapid'):
        persistent_case(sys.argv[1], variant)
    print('Sixteen native TCP scenarios passed against independent simulated Tuya bulbs.')
    bridge_drop_case()
