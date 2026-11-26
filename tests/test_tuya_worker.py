import importlib.util
import io
import json
from pathlib import Path
import unittest

spec = importlib.util.spec_from_file_location('tuya_worker', Path(__file__).resolve().parents[1] / 'server' / 'tuya-worker.py')
worker = importlib.util.module_from_spec(spec)
spec.loader.exec_module(worker)


class Driver:
    calls = []
    response = {'dps': {'20': False, '21': 'white', '22': 500}}
    def __init__(self, *args, **kwargs):
        self.calls.append('connect')
        if kwargs.get('version') == 3.4:
            self.socket = object()
    def status(self): self.calls.append('read'); return self.response
    def updatedps(self, indexes): self.calls.append(('refresh', indexes)); return self.response
    def receive(self): self.calls.append('receive'); return None
    def set_multiple_values(self, value, nowait=False):
        self.calls.append(('write', value))
        if isinstance(self.response.get('dps'), dict): self.response['dps'].update(value)
        return {'success': True}
    def set_socketTimeout(self, value): pass
    def set_socketRetryLimit(self, value): pass
    def close(self): self.calls.append('close')


class WorkerTests(unittest.TestCase):
    def setUp(self):
        Driver.calls = []
        Driver.response = {'dps': {'20': False, '21': 'white', '22': 500}}
        self.request = {'ip': '192.168.1.30', 'deviceId': 'testdevice12345', 'key': 'demo$Key12345678', 'protocol': '3.3', 'action': 'read'}
    def test_verification_reads_without_a_write(self):
        self.assertTrue(worker.run(self.request, Driver)['ok'])
        self.assertEqual(Driver.calls, ['connect', 'read', 'close'])
    def test_write_uses_only_a_requested_light_command(self):
        result = worker.run({**self.request, 'action': 'write', 'dps': {'20': True}}, Driver)
        self.assertTrue(result['ok'])
        self.assertEqual(Driver.calls, ['connect', ('write', {'20': True}), 'read', 'close'])
    def test_rejects_unsafe_operations_without_connecting(self):
        for change in [{'ip': '8.8.8.8'}, {'action': 'reset'}, {'protocol': '9.9'}]:
            self.assertFalse(worker.run({**self.request, **change}, Driver)['ok'])
        self.assertEqual(Driver.calls, [])
    def test_errors_never_return_key_or_raw_driver_payload(self):
        Driver.response = {'Error': 'sensitive demo$Key12345678', 'Err': '914', 'Payload': self.request}
        self.assertEqual(worker.run(self.request, Driver), {'ok': False, 'code': 'authentication_failed'})
        self.assertEqual(Driver.calls, ['connect', 'read', 'close'])
    def test_modern_fitop_reads_use_refresh_without_a_rejected_status_query(self):
        result = worker.run({**self.request, 'protocol': '3.4'}, Driver)
        self.assertTrue(result['ok'])
        self.assertEqual(Driver.calls, ['connect', ('refresh', [1, 2, 3, 4, 5, 20, 21, 22, 23, 24, 25, 26]), 'close'])

    def test_write_and_readback_share_one_authenticated_connection(self):
        result = worker.run({**self.request, 'protocol': '3.4', 'action': 'write', 'dps': {'20': True}}, Driver)
        self.assertTrue(result['ok'])
        self.assertEqual([call[0] if isinstance(call, tuple) else call for call in Driver.calls], ['connect', 'refresh', 'write', 'refresh', 'close'])

    def test_collects_partial_notifications_before_the_refresh_reply(self):
        complete = {'20': True, '21': 'colour', '22': 100, '23': 0, '24': '001e02ee0064'}
        class PartialDriver(Driver):
            def updatedps(self, indexes):
                self.calls.append('refresh')
                return {'dps': {'20': True, '26': 0}}
            def receive(self):
                self.calls.append('receive')
                return {'dps': {key: value for key, value in complete.items() if key != '20'}}
        result = worker.run({**self.request, 'protocol': '3.4', 'action': 'write', 'dps': {'20': True}}, PartialDriver)
        self.assertTrue(result['ok'])
        self.assertEqual(result['dps'], {**complete, '26': 0})
        self.assertEqual(Driver.calls, ['connect', 'refresh', 'receive', ('write', {'20': True}), 'refresh', 'receive', 'close'])

    def test_modern_bulbs_without_refresh_support_fall_back_without_replaying_write(self):
        class StatusOnly(Driver):
            def updatedps(self, indexes): self.calls.append('refresh'); return {'Err': '908'}
        result = worker.run({**self.request, 'protocol': '3.5', 'action': 'write', 'dps': {'20': True}}, StatusOnly)
        self.assertTrue(result['ok'])
        self.assertEqual(Driver.calls, ['connect', ('write', {'20': True}), 'refresh', 'close', 'connect', 'read', 'close'])

    def test_authentication_failure_does_not_retry_another_query(self):
        Driver.response = {'Error': 'sensitive demo$Key12345678', 'Err': '914'}
        result = worker.run({**self.request, 'protocol': '3.4'}, Driver)
        self.assertEqual(result, {'ok': False, 'code': 'authentication_failed'})
        self.assertNotIn('read', Driver.calls)

    def test_incomplete_bulb_state_is_not_reported_as_connected(self):
        Driver.response = {'dps': {'20': True}}
        for protocol in ('3.3', '3.4'):
            with self.subTest(protocol=protocol):
                self.assertEqual(worker.run({**self.request, 'protocol': protocol}, Driver), {'ok': False, 'code': 'connection_failed'})

    def test_refresh_exceptions_do_not_leak_credentials_or_replay_writes(self):
        class BrokenRefresh(Driver):
            def updatedps(self, indexes): raise ValueError('demo$Key12345678')
        result = worker.run({**self.request, 'protocol': '3.4', 'action': 'write', 'dps': {'20': True}}, BrokenRefresh)
        self.assertEqual(result, {'ok': False, 'code': 'connection_failed'})
        self.assertNotIn(('write', {'20': True}), Driver.calls)
        self.assertEqual(Driver.calls[-1], 'close')

    def test_persistent_session_sends_once_and_verifies_on_the_same_socket(self):
        class SendOnlyDriver(Driver):
            def set_socketRetryLimit(self, value): self.calls.append(('retries', value))
            def set_multiple_values(self, value, nowait=False):
                self.calls.append(('send', value, nowait))
                self.response['dps'].update(value)
                return None
        session = worker.BulbSession(SendOnlyDriver)
        request = {**self.request, 'protocol': '3.4'}
        self.assertTrue(session.run(request)['ok'])
        result = session.run({**request, 'action': 'write', 'dps': {'20': False, '22': 700}})
        self.assertEqual(result, {'ok': True, 'dps': {'20': False, '21': 'white', '22': 700}})
        self.assertEqual(Driver.calls[2:5], [('retries', 0), ('send', {'20': False, '22': 700}, True), ('retries', 1)])
        session.close()
        self.assertEqual(Driver.calls.count('connect'), 1)
        self.assertEqual(Driver.calls.count('close'), 1)

    def test_34_remembers_alternate_query_and_recovers_after_the_socket_drops(self):
        class StatusOnly(Driver):
            drop = False
            def updatedps(self, indexes): self.calls.append('refresh'); return {'Err': '908'}
            def status(self):
                if self.drop:
                    self.calls.append('dropped')
                    self.socket = None
                    return {'Err': '904'}
                return super().status()
        session = worker.BulbSession(StatusOnly)
        request = {**self.request, 'protocol': '3.4'}
        self.assertTrue(session.run(request)['ok'])
        session.device.drop = True
        self.assertTrue(session.run(request)['ok'])
        self.assertEqual(Driver.calls, ['connect', 'refresh', 'read', 'dropped', 'close', 'connect', 'read'])
        session.close()

    def test_34_collects_a_report_after_an_empty_ack_and_accepts_legacy_dps(self):
        class LegacyLayout(Driver):
            def updatedps(self, indexes):
                self.calls.append(('refresh', indexes))
                return None
            def receive(self):
                self.calls.append('receive')
                return {'dps': {'1': False, '2': 'white', '3': 128}}
        request = {**self.request, 'protocol': '3.4'}
        result = worker.run(request, LegacyLayout)
        self.assertTrue(result['ok'])
        self.assertIn(3, Driver.calls[1][1])
        self.assertEqual(Driver.calls[2:], ['receive', 'close'])

    def test_34_unconfirmed_write_keeps_the_verified_socket_for_the_next_read(self):
        class MissingAck(Driver):
            def set_multiple_values(self, value, nowait=False): self.calls.append(('write', value))
        session = worker.BulbSession(MissingAck)
        request = {**self.request, 'protocol': '3.4'}
        self.assertTrue(session.run(request)['ok'])
        result = session.run({**request, 'action': 'write', 'dps': {'22': 700}})
        self.assertEqual(result, {'ok': False, 'code': 'unconfirmed'})
        self.assertTrue(session.run(request)['ok'])
        self.assertEqual(Driver.calls.count(('write', {'22': 700})), 1)
        self.assertEqual(Driver.calls.count('connect'), 1)
        session.close()

    def test_confirms_changed_dps_from_notifications_without_a_full_refresh(self):
        class NotificationDriver(Driver):
            def set_multiple_values(self, value): self.calls.append(('write', value)); return {'dps': {'33': 'unrelated'}}
            def receive(self): self.calls.append('receive'); return {'dps': {'21': 'white', '22': 700}}
        session = worker.BulbSession(NotificationDriver)
        session.run(self.request)
        result = session.run({**self.request, 'action': 'write', 'dps': {'22': 700}})
        self.assertTrue(result['ok']); self.assertEqual(result['dps']['22'], 700)
        self.assertEqual(Driver.calls.count('read'), 1)
        self.assertEqual(Driver.calls.count('receive'), 1)
        session.close()

    def test_missing_ack_requires_verified_refresh_and_cannot_report_stale_success(self):
        class MissingAck(Driver):
            def set_multiple_values(self, value): self.calls.append(('write', value)); return None
        session = worker.BulbSession(MissingAck)
        session.run(self.request)
        result = session.run({**self.request, 'action': 'write', 'dps': {'22': 700}})
        self.assertEqual(result, {'ok': False, 'code': 'connection_failed'})
        self.assertIsNone(session.device)
        self.assertEqual(Driver.calls.count(('write', {'22': 700})), 1)
        self.assertEqual(Driver.calls.count('read'), 2)
        self.assertTrue(session.run(self.request)['ok'])
        self.assertEqual(Driver.calls.count('connect'), 2)
        session.close()

    def test_session_reconnects_when_device_address_or_credentials_change(self):
        session = worker.BulbSession(Driver)
        self.assertTrue(session.run(self.request)['ok'])
        self.assertTrue(session.run({**self.request, 'ip': '192.168.1.31'})['ok'])
        self.assertTrue(session.run({**self.request, 'ip': '192.168.1.31', 'key': 'otherKey12345678'})['ok'])
        session.close()
        self.assertEqual(Driver.calls.count('connect'), 3)
        self.assertEqual(Driver.calls.count('close'), 3)

    def test_persistent_stream_handles_multiple_requests_and_closes_at_eof(self):
        raw = '\n'.join(json.dumps(self.request) for _ in range(2)) + '\n'
        output = io.StringIO()
        worker.serve(io.BytesIO(raw.encode()), output, worker.BulbSession(Driver))
        replies = [json.loads(line) for line in output.getvalue().splitlines()]
        self.assertEqual(len(replies), 2)
        self.assertTrue(all(reply['ok'] for reply in replies))
        self.assertEqual(Driver.calls.count('connect'), 1)
        self.assertEqual(Driver.calls.count('close'), 1)

    def test_persistent_stream_rejects_oversized_requests_without_connecting(self):
        output = io.StringIO()
        worker.serve(io.BytesIO(b'x' * 8193 + b'\n'), output, worker.BulbSession(Driver))
        self.assertEqual(json.loads(output.getvalue()), {'ok': False, 'code': 'invalid_config'})
        self.assertEqual(Driver.calls, [])


if __name__ == '__main__': unittest.main()
