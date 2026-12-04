"""Bounded component journals and secret-free API request diagnostics."""
from datetime import datetime, timezone
import json
import os
from pathlib import Path
import re
import subprocess
import threading

LOCK = threading.Lock()
MAX_BYTES = 2 * 1024 * 1024
LEVELS = {'error': 3, 'warning': 4, 'info': 6, 'debug': 7}


def redact(message, secrets=()):
    value = str(message)[:32768]
    for secret in sorted({str(item) for item in secrets if item and len(str(item)) >= 8}, key=len, reverse=True):
        value = value.replace(secret, '[hidden]')
    value = re.sub(r'(?i)\b(?:https?|vless|tuic|hysteria2|hy2|ss)://[^\s"<>]+', '[url hidden]', value)
    value = re.sub(r'(?i)\b(?:bearer|basic)\s+[A-Za-z0-9+/_.=:-]+', '[authorization hidden]', value)
    value = re.sub(r'(/api/[^\s?"\']*)\?[^\s"\']+', r'\1?[query hidden]', value)
    value = re.sub(r'''(?ix)(["']?(?:password|passwd|token|secret|private_?key|authorization|uuid)["']?\s*[:=]\s*)(?:"[^"]*"|'[^']*'|[^\s,;}]+)''', r'\1[hidden]', value)
    return value[:4000]


def config_secrets(paths):
    result = []
    def visit(value):
        if isinstance(value, dict):
            for key, item in value.items():
                if key.lower().replace('_', '') in ('password', 'passwordsha256', 'token', 'secret', 'privatekey', 'auth', 'uuid', 'id') and isinstance(item, str):
                    result.append(item)
                visit(item)
        elif isinstance(value, list):
            for item in value: visit(item)
    for path in paths:
        try:
            path = Path(path)
            if path.stat().st_size <= 1024 * 1024: visit(json.loads(path.read_text(encoding='utf-8')))
        except (OSError, ValueError): continue
    return result


def record_event(root, event):
    """Never accept request bodies, query strings, headers or exception messages."""
    allowed = ('request_id', 'method', 'route', 'component', 'consumer_id', 'status', 'duration_ms', 'exception', 'state')
    value = {key: event[key] for key in allowed if key in event}
    value['at'] = datetime.now(timezone.utc).isoformat()
    value['level'] = 'error' if value.get('status', 200) >= 500 else 'warning' if value.get('status', 200) >= 400 else 'info'
    folder = Path(root) / 'diagnostics'
    try:
        with LOCK:
            folder.mkdir(mode=0o700, parents=True, exist_ok=True)
            target = folder / 'api-events.jsonl'
            if target.exists() and target.stat().st_size >= MAX_BYTES:
                oldest = folder / 'api-events.jsonl.2'
                oldest.unlink(missing_ok=True)
                previous = folder / 'api-events.jsonl.1'
                if previous.exists(): previous.replace(oldest)
                target.replace(previous)
            descriptor = os.open(target, os.O_CREAT | os.O_APPEND | os.O_WRONLY, 0o600)
            with os.fdopen(descriptor, 'a', encoding='utf-8') as stream:
                stream.write(json.dumps(value, ensure_ascii=False) + '\n')
        return True
    except OSError:
        return False


def consumer_matches(message, clients):
    result = []
    for client in clients:
        aliases = (client['id'], client.get('public_key', ''), *client.get('aliases', []))
        if any(len(str(alias)) >= 8 and re.search(r'(?<![A-Za-z0-9_-])' + re.escape(str(alias)) + r'(?![A-Za-z0-9_-])', message) for alias in aliases if alias):
            result.append(client['id'])
    return result


def read_events(root, since, limit):
    result = []
    available = False
    with LOCK:
        for suffix in ('', '.1', '.2'):
            path = Path(root) / 'diagnostics' / ('api-events.jsonl' + suffix)
            try:
                lines = path.read_text(encoding='utf-8').splitlines()
                available = True
            except FileNotFoundError: continue
            except OSError: return [], False
            for line in reversed(lines):
                try:
                    value = json.loads(line)
                    if datetime.fromisoformat(value['at']) < since: break
                    value.update(source='api', consumers=[value['consumer_id']] if value.get('consumer_id') else [])
                    result.append(value)
                    if len(result) >= limit: return result, available
                except (ValueError, KeyError, TypeError): continue
    return result, available


def collect(root, components, clients, *, component='all', consumer='', level='info', minutes=60, limit=200, request_id='', secrets=()):
    since = datetime.fromtimestamp(datetime.now(timezone.utc).timestamp() - minutes * 60, timezone.utc)
    selected = components if component == 'all' else {component: components[component]}
    units = {value['unit']: key for key, value in selected.items()}
    command = ['journalctl', '--no-pager', '-r', '-o', 'json', '-n', str(min(1500, limit * 3)), '--since', since.isoformat(), '-p', str(LEVELS[level])]
    for unit in units: command.extend(['-u', unit])
    entries = []
    journal_state = 'ready'
    try:
        response = subprocess.run(command, capture_output=True, text=True, timeout=12, check=False)
        if response.returncode: journal_state = 'unavailable'
        else:
            for line in response.stdout.splitlines():
                try:
                    value = json.loads(line)
                    message = value.get('MESSAGE', '')
                    if not isinstance(message, str): continue
                    priority = int(value.get('PRIORITY', 6))
                    component_id = units.get(value.get('_SYSTEMD_UNIT'))
                    if not component_id: continue
                    entries.append(dict(at=datetime.fromtimestamp(int(value['__REALTIME_TIMESTAMP']) / 1000000, timezone.utc).isoformat(),
                                        component=component_id, source='journal', unit=value['_SYSTEMD_UNIT'],
                                        level='error' if priority <= 3 else 'warning' if priority <= 4 else 'info' if priority <= 6 else 'debug',
                                        consumers=consumer_matches(message, clients), message=redact(message, secrets),
                                        cursor=str(value.get('__CURSOR', ''))[:512]))
                except (ValueError, TypeError, KeyError): journal_state = 'partial'
    except (OSError, subprocess.TimeoutExpired): journal_state = 'unavailable'
    events, events_available = read_events(root, since, limit * 3)
    events = [value for value in events if value.get('component') in selected]
    entries.extend(events)
    sampled = len(entries)
    entries = [value for value in entries if LEVELS.get(value.get('level'), 7) <= LEVELS[level]
               and (not consumer or consumer in value['consumers'])
               and (not request_id or value.get('request_id') == request_id)]
    entries.sort(key=lambda value: value['at'], reverse=True)
    counts = {}
    for value in entries:
        if value['level'] in ('error', 'warning'):
            counts[value['component']] = counts.get(value['component'], 0) + 1
    return dict(items=entries[:limit], sampled=sampled, truncated=len(entries) > limit or sampled >= limit * 3,
                sources=dict(journal=journal_state, api='ready' if events_available else 'unavailable'),
                issues=counts, checked_at=datetime.now(timezone.utc).isoformat(),
                components=[dict(id=key, name=value['name']) for key, value in components.items()],
                consumers=[dict(id=value['id'], name=value.get('name', value['id']), protocol=value['protocol']) for value in clients])
