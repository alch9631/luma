"""Short-lived Tuya QR authorization. All credentials use private stdin/stdout IPC."""
import base64
import io
import json
import logging
import re
import sys
from urllib.parse import urlparse

# Public authorization client used by Home Assistant and Tuya Local. This is not
# an app secret. The approval screen may identify the integration as Home Assistant.
CLIENT_ID = 'HA_3y9q4ak7g4ephrvke'
SCHEMA = 'haauthorize'


def valid_endpoint(value):
    url = urlparse(value)
    domains = ('iotbing.com', 'tuyaeu.com', 'tuyaus.com', 'tuyacn.com', 'tuya.com', 'tuyaindia.com')
    return (url.scheme == 'https' and not url.username and not url.password
            and url.port in (None, 443) and url.path in ('', '/')
            and not url.query and not url.fragment
            and any(url.hostname == domain or (url.hostname or '').endswith('.' + domain) for domain in domains))


def render_qr(token):
    import qrcode
    import qrcode.image.pure
    image = qrcode.make('tuyaSmart--qrLogin?token=' + token,
                        image_factory=qrcode.image.pure.PyPNGImage,
                        error_correction=qrcode.constants.ERROR_CORRECT_Q, border=4)
    output = io.BytesIO()
    image.save(output)
    return 'data:image/png;base64,' + base64.b64encode(output.getvalue()).decode()


def run(request, login=None, api_factory=None, qr_renderer=render_qr):
    try:
        user_code = request.get('userCode', '')
        if not isinstance(user_code, str) or not re.fullmatch(r'[A-Za-z0-9_-]{4,100}', user_code):
            return {'ok': False, 'code': 'invalid_user_code'}
        action = request.get('action')
        if action not in ('start', 'poll', 'device'):
            return {'ok': False, 'code': 'invalid_config'}
        if action in ('start', 'poll'):
            if login is None:
                from tuya_sharing import LoginControl
                login = LoginControl()
            if action == 'start':
                response = login.qr_code(CLIENT_ID, SCHEMA, user_code)
                token = response.get('result', {}).get('qrcode', '') if response.get('success') else ''
                if not isinstance(token, str) or not re.fullmatch(r'[A-Za-z0-9_-]{1,512}', token):
                    return {'ok': False, 'code': 'qr_rejected'}
                return {'ok': True, 'token': token, 'image': qr_renderer(token)}
            token = request.get('token', '')
            if not isinstance(token, str) or not re.fullmatch(r'[A-Za-z0-9_-]{1,512}', token):
                return {'ok': False, 'code': 'invalid_config'}
            approved, info = login.login_result(token, CLIENT_ID, user_code)
            if not approved:
                if re.search(r'designated\s*app|app.*not\s*(support|allow)|app.*mismatch', str(info.get('msg', '')), re.I):
                    return {'ok': False, 'code': 'app_not_supported'}
                expired = bool(re.search(r'expir|timed?\s*out', str(info.get('msg', '')), re.I))
                return {'ok': True, 'status': 'expired' if expired else 'pending'}
            if not valid_endpoint(info.get('endpoint', '')):
                return {'ok': False, 'code': 'invalid_endpoint'}
            fields = ('t', 'uid', 'expire_time', 'access_token', 'refresh_token')
            if not all(info.get(field) for field in fields):
                return {'ok': False, 'code': 'cloud_failed'}
            return {'ok': True, 'status': 'approved', 'auth': {
                'endpoint': info['endpoint'].rstrip('/'),
                'tokenInfo': {field: info[field] for field in fields}}}
        auth, device_id = request.get('auth', {}), request.get('deviceId', '')
        if not re.fullmatch(r'[A-Za-z0-9_-]{1,80}', device_id) or not valid_endpoint(auth.get('endpoint', '')):
            return {'ok': False, 'code': 'invalid_config'}
        if api_factory is None:
            from tuya_sharing.customerapi import CustomerApi, CustomerTokenInfo
            api_factory = lambda value, code: CustomerApi(CustomerTokenInfo(value['tokenInfo']), CLIENT_ID, code, value['endpoint'], None)
        api = api_factory(auth, user_code)
        # Read only the candidate's details. Never enumerate or command other devices.
        response = api.get('/v1.0/m/life/ha/devices/detail', {'devIds': device_id})
        devices = response.get('result', []) if response and response.get('success') else []
        device = next((item for item in devices if item.get('id') == device_id), None)
        if not device:
            return {'ok': False, 'code': 'device_not_shared'}
        local_key = device.get('local_key', '')
        if not isinstance(local_key, str) or not re.fullmatch(r'[\x20-\x7e]{16}', local_key):
            return {'ok': False, 'code': 'local_key_unavailable'}
        return {'ok': True, 'localKey': local_key, 'name': str(device.get('name', ''))[:45]}
    except ImportError:
        return {'ok': False, 'code': 'runtime_unavailable'}
    except Exception:
        return {'ok': False, 'code': 'cloud_failed'}


if __name__ == '__main__':
    logging.disable(logging.CRITICAL)
    try:
        raw = sys.stdin.buffer.read(16385)
        result = run(json.loads(raw)) if len(raw) <= 16384 else {'ok': False, 'code': 'invalid_config'}
    except Exception:
        result = {'ok': False, 'code': 'invalid_config'}
    print(json.dumps(result, separators=(',', ':')))
