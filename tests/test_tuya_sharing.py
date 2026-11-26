import importlib.util
from pathlib import Path
import unittest

spec = importlib.util.spec_from_file_location('tuya_sharing_worker', Path(__file__).resolve().parents[1] / 'server' / 'tuya-sharing-worker.py')
worker = importlib.util.module_from_spec(spec)
spec.loader.exec_module(worker)
KEY = 'demo$Key12345678'
AUTH = {'endpoint': 'https://apigw.iotbing.com', 'tokenInfo': {'access_token': 'private-access', 'refresh_token': 'private-refresh'}}


class Login:
    def qr_code(self, client, schema, code):
        self.request = (client, schema, code)
        return {'success': True, 'result': {'qrcode': 'test-qr-token'}}
    def login_result(self, token, client, code):
        return True, {'endpoint': AUTH['endpoint'], 't': 123, 'uid': 'private-user', 'expire_time': 7200, 'access_token': 'private-access', 'refresh_token': 'private-refresh', 'unneeded': 'discard-me'}


class Api:
    calls = []
    devices = [{'id': 'bulb123', 'local_key': KEY, 'name': 'My bulb', 'unneeded': 'not-returned'}]
    def get(self, path, params):
        self.calls.append((path, params))
        return {'success': True, 'result': self.devices}


class SharingTests(unittest.TestCase):
    def test_creates_real_login_payload_without_password(self):
        login = Login()
        result = worker.run({'action': 'start', 'userCode': 'AbCd1234'}, login=login, qr_renderer=lambda token: 'test-image:' + token)
        self.assertEqual(result, {'ok': True, 'token': 'test-qr-token', 'image': 'test-image:test-qr-token'})
        self.assertEqual(login.request[2], 'AbCd1234')
    def test_rejects_query_injection_and_unknown_operations_before_network(self):
        for request in [{'action': 'start', 'userCode': 'x&clientid=bad'}, {'action': 'reset', 'userCode': 'AbCd1234'}]:
            self.assertFalse(worker.run(request, login=object())['ok'])
    def test_waits_for_confirmation_and_recognizes_expired_codes(self):
        class Pending(Login):
            def login_result(self, *args): return False, {'msg': 'waiting for confirmation'}
        class Expired(Login):
            def login_result(self, *args): return False, {'msg': 'QR code expired'}
        request = {'action': 'poll', 'userCode': 'AbCd1234', 'token': 'test-qr-token'}
        self.assertEqual(worker.run(request, login=Pending()), {'ok': True, 'status': 'pending'})
        self.assertEqual(worker.run(request, login=Expired()), {'ok': True, 'status': 'expired'})
    def test_app_rejection_is_not_reported_as_pending_approval(self):
        class Rejected(Login):
            def login_result(self, *args): return False, {'msg': 'Please use the designated APP to scan the code to log in'}
        result = worker.run({'action': 'poll', 'userCode': 'AbCd1234', 'token': 'test-qr-token'}, login=Rejected())
        self.assertEqual(result, {'ok': False, 'code': 'app_not_supported'})
    def test_approved_tokens_are_limited_to_private_ipc_fields(self):
        result = worker.run({'action': 'poll', 'userCode': 'AbCd1234', 'token': 'test-qr-token'}, login=Login())
        self.assertEqual(result['status'], 'approved')
        self.assertNotIn('unneeded', str(result))
    def test_reads_only_the_selected_bulb_and_does_not_return_other_devices(self):
        Api.calls = []
        result = worker.run({'action': 'device', 'userCode': 'AbCd1234', 'auth': AUTH, 'deviceId': 'bulb123'}, api_factory=lambda *args: Api())
        self.assertEqual(result, {'ok': True, 'localKey': KEY, 'name': 'My bulb'})
        self.assertEqual(Api.calls, [('/v1.0/m/life/ha/devices/detail', {'devIds': 'bulb123'})])
    def test_rejects_a_different_account_or_missing_local_key(self):
        class Different(Api): devices = [{'id': 'other-bulb', 'local_key': KEY}]
        class NoKey(Api): devices = [{'id': 'bulb123'}]
        request = {'action': 'device', 'userCode': 'AbCd1234', 'auth': AUTH, 'deviceId': 'bulb123'}
        self.assertEqual(worker.run(request, api_factory=lambda *args: Different())['code'], 'device_not_shared')
        self.assertEqual(worker.run(request, api_factory=lambda *args: NoKey())['code'], 'local_key_unavailable')
    def test_refuses_external_or_private_authorization_servers(self):
        for endpoint in ['http://apigw.iotbing.com', 'https://127.0.0.1', 'https://tuya.com.attacker.test', 'https://x@apigw.iotbing.com', 'https://apigw.iotbing.com/path']:
            self.assertFalse(worker.valid_endpoint(endpoint))
    def test_errors_never_echo_authentication_material(self):
        def fail(*args): raise ValueError(str(AUTH))
        result = worker.run({'action': 'device', 'userCode': 'AbCd1234', 'auth': AUTH, 'deviceId': 'bulb123'}, api_factory=fail)
        self.assertEqual(result, {'ok': False, 'code': 'cloud_failed'})


if __name__ == '__main__': unittest.main()
