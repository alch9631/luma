import importlib.util
from pathlib import Path
import sys
import types
import unittest
from unittest.mock import patch

spec = importlib.util.spec_from_file_location('tuya_discovery_worker', Path(__file__).resolve().parents[1] / 'server' / 'tuya-discovery-worker.py')
worker = importlib.util.module_from_spec(spec)
spec.loader.exec_module(worker)
INTERFACES = [{'address': '192.168.1.10', 'netmask': '255.255.255.0'}]
NOW = '2026-10-30T12:00:00.000Z'
DEVICE = {'gwId': 'testdevice12345', 'ip': '192.168.1.30', 'version': '3.4', 'productKey': 'product123', 'key': 'private-local-key', 'dps': {'20': True}}


class DiscoveryTests(unittest.TestCase):
    def test_sdk_is_scoped_to_home_interfaces_without_loading_cached_keys(self):
        sdk = types.ModuleType('tinytuya')
        original_interfaces = lambda: {'255.255.255.255': '100.64.1.2'}
        original_loader = lambda *args: [{'key': 'private-local-key'}]
        observed = {}
        def devices(**kwargs):
            observed['interfaces'] = sdk.scanner.get_ip_to_broadcast()
            observed['cached_devices'] = sdk.load_devicefile('devices.json')
            return {}
        sdk.scanner = types.SimpleNamespace(get_ip_to_broadcast=original_interfaces, devices=devices)
        sdk.load_devicefile = original_loader
        with patch.dict(sys.modules, {'tinytuya': sdk}):
            worker.scan_lan(worker.lan_interfaces(INTERFACES), poll=False, forcescan=False)
        self.assertEqual(observed['interfaces'], {'192.168.1.255': '192.168.1.10'})
        self.assertEqual(observed['cached_devices'], [])
        self.assertIs(sdk.scanner.get_ip_to_broadcast, original_interfaces)
        self.assertIs(sdk.load_devicefile, original_loader)
    def test_discovery_never_polls_for_state_or_force_scans(self):
        calls = []
        def scan(**kwargs):
            calls.append(kwargs)
            print('suppressed SDK output')
            return {'testdevice12345': DEVICE}
        result = worker.run({'interfaces': INTERFACES}, scan=scan, now=NOW)
        self.assertTrue(result['ok'])
        self.assertEqual(calls[0]['poll'], False)
        self.assertEqual(calls[0]['forcescan'], False)
        self.assertEqual(calls[0]['verbose'], False)
        self.assertEqual(calls[0]['scantime'], 4)
        self.assertTrue(calls[0]['byID'])
        self.assertEqual(result['devices'][0]['id'], 'tuya.testdevice12345')
        self.assertEqual(result['devices'][0]['currentState'], None)
        self.assertNotIn('private-local-key', str(result))
        self.assertNotIn('dps', str(result))
    def test_does_not_treat_a_mac_guessed_from_device_id_as_observed(self):
        sdk = types.ModuleType('tinytuya')
        device_id = '00112233aabbccddeeff'
        sdk.scanner = types.SimpleNamespace(
            get_ip_to_broadcast=lambda: {},
            devices=lambda **kwargs: {device_id: {**DEVICE, 'gwId': device_id, 'id': device_id, 'mac': 'aa:bb:cc:dd:ee:ff'}})
        sdk.load_devicefile = lambda *args: []
        with patch.dict(sys.modules, {'tinytuya': sdk}):
            result = worker.run({'interfaces': INTERFACES}, now=NOW)
        self.assertEqual(result['devices'][0]['deviceId'], device_id)
        self.assertEqual(result['devices'][0]['mac'], '')
    def test_ignores_public_off_subnet_and_ambiguous_identifiers(self):
        rows = [DEVICE, {**DEVICE, 'ip': '8.8.8.8'}, {**DEVICE, 'ip': '192.168.2.30'}, {**DEVICE, 'id': 'different12345'}]
        result = worker.sanitize(rows, worker.lan_interfaces(INTERFACES), NOW)
        self.assertEqual(len(result), 1)
    def test_unknown_mac_is_not_invented_and_product_id_is_not_a_key(self):
        result = worker.sanitize([DEVICE], worker.lan_interfaces(INTERFACES), NOW)[0]
        self.assertEqual(result['mac'], '')
        self.assertEqual(result['productId'], 'product123')
        self.assertEqual(result['status'], 'needs_key')
        self.assertEqual(result['lastSeen'], NOW)
    def test_invalid_interfaces_do_not_start_discovery(self):
        def fail(**kwargs): raise AssertionError('must not scan')
        for interfaces in [[], [{'address': '8.8.8.8', 'netmask': '255.255.255.0'}], [{'address': '192.168.1.10', 'netmask': '255.0.255.0'}]]:
            self.assertEqual(worker.run({'interfaces': interfaces}, scan=fail), {'ok': True, 'devices': []})
    def test_errors_are_redacted(self):
        def fail(**kwargs): raise ValueError('private-local-key')
        self.assertEqual(worker.run({'interfaces': INTERFACES}, scan=fail), {'ok': False, 'code': 'discovery_failed'})


if __name__ == '__main__': unittest.main()
