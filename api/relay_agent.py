"""Local administrator bridge; never shares panel credentials with the agent."""
import hashlib
import json
import os
from pathlib import Path
import secrets
import ssl
import tempfile
import threading
import urllib.error
import urllib.request

CONFIG_DIR = Path('/etc/vps-control-relay-agent')
TOKEN_LOCK = threading.Lock()


def api_port(config):
    port = config.get('api_port', 9443)
    if type(port) is not int or not 1024 <= port <= 65535 or 20000 <= port <= 20999:
        raise ValueError('Invalid Relay API port')
    return port


def connection(config_dir=CONFIG_DIR, reveal=False):
    root = Path(config_dir)
    config = json.loads((root / 'config.json').read_text())
    der = ssl.PEM_cert_to_DER_cert((root / 'server.crt').read_text())
    result = {'api_version': 1, 'agent_url': f"https://{config['public_ip']}:{api_port(config)}",
              'certificate_sha256': hashlib.sha256(der).hexdigest()}
    if reveal: result['token'] = (root / 'token').read_text().strip()
    return result


def local_request(path, config_dir=CONFIG_DIR, *, method='GET', body=None, revision=None):
    root = Path(config_dir)
    context = ssl.create_default_context(cafile=str(root / 'server.crt'))
    token = (root / 'token').read_text().strip()
    port = api_port(json.loads((root / 'config.json').read_text()))
    headers = {'Authorization': 'Bearer '+token, 'Content-Type': 'application/json'}
    if revision is not None: headers['If-Match'] = str(revision)
    request = urllib.request.Request(f'https://127.0.0.1:{port}'+path, method=method,
                                    data=json.dumps(body).encode() if body is not None else None, headers=headers)
    with urllib.request.urlopen(request, context=context, timeout=12 if method != 'GET' else 4) as response:
        return json.load(response)


def public_status(status, routes):
    """Expose the integration contract, never arbitrary upstream fields or secrets."""
    if not isinstance(status, dict) or not isinstance(routes, dict) or not isinstance(routes.get('items'), list):
        raise ValueError('Invalid Agent status')
    if status.get('revision') != routes.get('revision'):
        raise ValueError('Agent revision changed during read')
    result = {key: status[key] for key in ('api_version', 'version', 'revision', 'enabled', 'capabilities', 'listen_ports') if key in status}
    for section, keys in (
        ('security', ('state', 'controller_ip', 'api_source_restricted', 'unauthenticated_external_routes')),
        ('addresses', ('ipv4', 'ipv6', 'domains', 'cdn_domains', 'updated_at')),
        ('updates', ('enabled', 'state', 'channel', 'version', 'checked_at')),
    ):
        value = status.get(section)
        if isinstance(value, dict): result[section] = {key: value[key] for key in keys if key in value}
    result['items'] = [{key: item[key] for key in (
        'id', 'transport', 'listen_port', 'target_ip', 'target_port', 'source_ip', 'state',
        'sent_bytes', 'received_bytes', 'sessions', 'target_verified',
    ) if key in item} for item in routes['items'] if isinstance(item, dict)]
    return result


def write_private(path, value, mode, gid):
    fd, temporary = tempfile.mkstemp(prefix='.relay-', dir=path.parent)
    try:
        os.fchmod(fd, mode)
        os.fchown(fd, 0, gid)
        with os.fdopen(fd, 'w') as stream:
            stream.write(value)
            stream.flush()
            os.fsync(stream.fileno())
        os.replace(temporary, path)
    finally:
        if os.path.exists(temporary): os.unlink(temporary)


def rotate_token(config_dir=CONFIG_DIR):
    root = Path(config_dir)
    with TOKEN_LOCK:
        path = root / 'config.json'
        previous_config, previous_token = path.read_text(), (root / 'token').read_text()
        config = json.loads(previous_config)
        gid = path.stat().st_gid
        token = secrets.token_urlsafe(48)
        config['token_sha256'] = hashlib.sha256(token.encode()).hexdigest()
        try:
            write_private(path, json.dumps(config), 0o640, gid)
            write_private(root / 'token', token, 0o600, 0)
        except OSError:
            write_private(path, previous_config, 0o640, gid)
            write_private(root / 'token', previous_token, 0o600, 0)
            raise
    # The agent reads only the hash for each request; listeners keep running.
    return connection(root, reveal=True)
