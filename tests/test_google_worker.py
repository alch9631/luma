import asyncio
import importlib.util
from pathlib import Path
from types import SimpleNamespace
import unittest

spec = importlib.util.spec_from_file_location('google_worker', Path(__file__).resolve().parents[1] / 'server' / 'google-worker.py')
worker = importlib.util.module_from_spec(spec)
spec.loader.exec_module(worker)


class Assistant:
    calls = []
    response = ('', b'ignored-html', b'mp3-reply')
    async def __aenter__(self): return self
    async def __aexit__(self, *args): pass
    async def assist(self, text): self.calls.append(text); return self.response


class WorkerTests(unittest.TestCase):
    def setUp(self):
        Assistant.calls = []
        self.request = {'name': 'A60 Smart Bulb RGBCW WiFi', 'language': 'en-US', 'action': 'on', 'accessToken': 'private-access-token'}
    def call(self, request, assistant=None):
        return asyncio.run(worker.run(request, assistant_factory=lambda *args: assistant or Assistant()))
    def test_generates_fixed_light_commands_in_both_languages(self):
        self.assertEqual(worker.command_text(self.request), 'Turn on the light named A60 Smart Bulb RGBCW WiFi')
        self.assertEqual(worker.command_text({**self.request, 'language': 'de-DE', 'action': 'off'}), 'Schalte die Lampe A60 Smart Bulb RGBCW WiFi aus')
        self.assertIn('50 percent', worker.command_text({**self.request, 'action': 'brightness', 'value': 50}))
        self.assertIn('auf rot', worker.command_text({**self.request, 'language': 'de-DE', 'action': 'color', 'value': 'red'}))
    def test_sends_only_the_generated_query_and_discards_html(self):
        result = self.call(self.request)
        self.assertTrue(result['ok'])
        self.assertEqual(Assistant.calls, ['Turn on the light named A60 Smart Bulb RGBCW WiFi'])
        self.assertNotIn('ignored-html', str(result))
        self.assertNotIn(self.request['accessToken'], str(result))
        self.assertNotIn('on', result)
    def test_rejects_arbitrary_queries_invalid_names_and_invalid_values(self):
        for change in [{'action': 'query', 'query': 'unlock a door'}, {'name': 'lamp; run command'}, {'name': 'lamp\nother'}, {'action': 'brightness', 'value': True}, {'action': 'brightness', 'value': 101}, {'action': 'color', 'value': 'unknown'}, {'language': 'xx-YY'}]:
            self.assertEqual(self.call({**self.request, **change}), {'ok': False, 'code': 'invalid_command'})
        self.assertEqual(Assistant.calls, [])
    def test_does_not_connect_without_an_access_token(self):
        self.assertEqual(self.call({**self.request, 'accessToken': ''}), {'ok': False, 'code': 'authorization_required'})
        self.assertEqual(Assistant.calls, [])
    def test_errors_never_echo_private_credentials(self):
        class Broken(Assistant):
            async def assist(self, text): raise ValueError('private-access-token')
        self.assertEqual(self.call(self.request, Broken()), {'ok': False, 'code': 'google_failed'})
    def test_authentication_failure_requests_sign_in_again(self):
        class Unauthorized(Exception):
            def code(self): return SimpleNamespace(name='UNAUTHENTICATED')
        class Broken(Assistant):
            async def assist(self, text): raise Unauthorized()
        self.assertEqual(self.call(self.request, Broken()), {'ok': False, 'code': 'authorization_required'})


if __name__ == '__main__': unittest.main()
