"""Google Assistant SDK commands. Account tokens arrive only through private IPC."""
import asyncio
import base64
import json
import logging
import re
import sys

COLORS = {'warm': ('warm white', 'warmweiß'), 'cool': ('cool white', 'kaltweiß'), 'red': ('red', 'rot'),
          'blue': ('blue', 'blau'), 'green': ('green', 'grün'), 'purple': ('purple', 'lila'), 'white': ('white', 'weiß')}


def command_text(request):
    name, language, action = request.get('name', ''), request.get('language', 'en-US'), request.get('action')
    if not isinstance(name, str) or not 1 <= len(name) <= 80 or not all(character.isalnum() or character in " _-'’.()" for character in name):
        raise ValueError('invalid_name')
    if language not in ('en-US', 'de-DE'):
        raise ValueError('invalid_language')
    german = language == 'de-DE'
    if action in ('on', 'off'):
        return f'Schalte die Lampe {name} {"ein" if action == "on" else "aus"}' if german else f'Turn {"on" if action == "on" else "off"} the light named {name}'
    value = request.get('value')
    if action == 'brightness' and isinstance(value, int) and not isinstance(value, bool) and 1 <= value <= 100:
        return f'Stelle die Helligkeit der Lampe {name} auf {value} Prozent' if german else f'Set the brightness of the light named {name} to {value} percent'
    if action == 'color' and isinstance(value, str) and value in COLORS:
        return f'Stelle die Farbe der Lampe {name} auf {COLORS[value][1]}' if german else f'Set the light named {name} to {COLORS[value][0]}'
    raise ValueError('invalid_action')


async def run(request, assistant_factory=None):
    try:
        text = command_text(request)
    except Exception:
        return {'ok': False, 'code': 'invalid_command'}
    token = request.get('accessToken')
    if not isinstance(token, str) or not token or len(token) > 8192:
        return {'ok': False, 'code': 'authorization_required'}
    try:
        if assistant_factory is None:
            from gassist_text import TextAssistantAsync
            from google.oauth2.credentials import Credentials
            assistant_factory = lambda value, language: TextAssistantAsync(Credentials(value), language, audio_out=True, deadline_sec=18)
        async with assistant_factory(token, request.get('language', 'en-US')) as assistant:
            response = await asyncio.wait_for(assistant.assist(text), timeout=20)
        # HTML responses are discarded. A response does not prove physical state.
        reply = response[0] if isinstance(response[0], str) else ''
        audio = response[2] if isinstance(response[2], bytes) and len(response[2]) <= 1024 * 1024 else b''
        return {'ok': True, 'message': reply[:1500], 'audio': base64.b64encode(audio).decode() if audio else None}
    except ImportError:
        return {'ok': False, 'code': 'runtime_unavailable'}
    except Exception as error:
        try:
            if error.code().name == 'UNAUTHENTICATED':
                return {'ok': False, 'code': 'authorization_required'}
        except Exception:
            pass
        return {'ok': False, 'code': 'google_failed'}


if __name__ == '__main__':
    logging.disable(logging.CRITICAL)
    try:
        raw = sys.stdin.buffer.read(16385)
        result = asyncio.run(run(json.loads(raw))) if len(raw) <= 16384 else {'ok': False, 'code': 'invalid_command'}
    except Exception:
        result = {'ok': False, 'code': 'invalid_command'}
    print(json.dumps(result, separators=(',', ':')))
