"""Durable two-hop orchestration over the public Agent control contract."""
import hashlib
import hmac
import http.client
import ipaddress
import json
import os
from pathlib import Path
import re
import ssl
import tempfile
import threading
import time
import diagnostic_logs
from urllib.parse import urlsplit
from datetime import datetime, timezone

LOCK = threading.RLock()


class ChainError(Exception):
    def __init__(self, message, status=409):
        super().__init__(message)
        self.status = status


def public_ipv4(value):
    try:
        address = ipaddress.ip_address(value)
        if address.version == 4 and address.is_global and not address.is_multicast: return str(address)
    except (ValueError, TypeError): pass
    raise ChainError('Нужен публичный IPv4', 422)


def source_settings(value):
    if not isinstance(value, dict): raise ChainError('Вставьте параметры подключения другого Agent', 422)
    try:
        url = urlsplit(value['agent_url'])
        host = public_ipv4(url.hostname)
        port = url.port or 443
        pin, token = value['certificate_sha256'], value['token']
        valid = (url.scheme == 'https' and url.path in ('', '/') and not url.query and not url.fragment
                 and not url.username and not url.password and 1024 <= port <= 65535 and not 20000 <= port <= 20999
                 and isinstance(pin, str) and re.fullmatch(r'[0-9a-f]{64}', pin)
                 and isinstance(token, str) and re.fullmatch(r'[A-Za-z0-9_-]{16,256}', token))
        if not valid: raise ValueError()
    except (KeyError, ValueError, TypeError): raise ChainError('Некорректные параметры Agent: HTTPS, IPv4, SHA-256 и токен обязательны', 422) from None
    return dict(agent_url=f'https://{host}:{port}', certificate_sha256=pin, token=token)


def remote_request(source, path, *, method='GET', body=None, revision=None):
    source = source_settings(source)
    url = urlsplit(source['agent_url'])
    context = ssl.SSLContext(ssl.PROTOCOL_TLS_CLIENT)
    context.minimum_version = ssl.TLSVersion.TLSv1_2
    context.check_hostname = False
    context.verify_mode = ssl.CERT_NONE  # The exact saved DER fingerprint is mandatory below.
    connection = http.client.HTTPSConnection(url.hostname, url.port, context=context, timeout=12)
    try:
        connection.connect()
        digest = hashlib.sha256(connection.sock.getpeercert(binary_form=True)).hexdigest()
        if not hmac.compare_digest(digest, source['certificate_sha256']):
            raise ChainError('Сертификат другого Agent изменился. Команда не отправлена.', 409)
        headers = {'Authorization': 'Bearer ' + source['token'], 'Content-Type': 'application/json'}
        if revision is not None: headers['If-Match'] = str(revision)
        connection.request(method, path, body=json.dumps(body).encode() if body is not None else None, headers=headers)
        response = connection.getresponse()
        data = response.read(2 * 1024 * 1024 + 1)
        if response.status >= 300: raise ChainError(f'Agent отклонил запрос (HTTP {response.status})', response.status if response.status in (401, 403, 404, 409, 422, 428) else 503)
        if len(data) > 2 * 1024 * 1024: raise ValueError()
        return json.loads(data)
    except ChainError: raise
    except (OSError, ValueError, http.client.HTTPException): raise ChainError('Ответ другого Agent не подтверждён', 503) from None
    finally: connection.close()


class Chains:
    def __init__(self, root, local, connection, remote=remote_request):
        self.path = Path(root) / 'relay-chains.json'
        self.local, self.connection, self.remote = local, connection, remote

    def load(self):
        try:
            data = json.loads(self.path.read_text(encoding='utf-8'))
            if not isinstance(data, dict) or data.get('schema') != 1 or not isinstance(data.get('items'), dict): raise ValueError()
            return data
        except FileNotFoundError: return {'schema': 1, 'items': {}}
        except (OSError, ValueError): raise ChainError('Хранилище цепочек недоступно; изменения заблокированы', 503) from None

    def save(self, data):
        self.path.parent.mkdir(parents=True, exist_ok=True)
        fd, name = tempfile.mkstemp(prefix='.chains-', dir=self.path.parent)
        try:
            os.chmod(name, 0o600)
            with os.fdopen(fd, 'w', encoding='utf-8') as stream:
                json.dump(data, stream, ensure_ascii=False); stream.flush(); os.fsync(stream.fileno())
            os.replace(name, self.path)
        finally:
            if os.path.exists(name): os.unlink(name)

    @staticmethod
    def public(item):
        value = {key: item[key] for key in ('id', 'name', 'transport', 'source_url', 'local_ip', 'source_port', 'local_port', 'target_ip', 'target_port', 'source_ip', 'state', 'revision', 'operation_id', 'action', 'hops', 'checked_at', 'error') if key in item}
        if 'nodes' in item:
            value['nodes'] = [{key: node[key] for key in ('ip', 'listen_port', 'local')} for node in item['nodes']]
        return value

    @staticmethod
    def hop_names(item):
        return ['hop' + str(index) for index in range(len(item['nodes']))] if 'nodes' in item else ['source', 'local']

    def inventory(self, item, hop):
        node = item['nodes'][int(hop[3:])] if 'nodes' in item else None
        request = self.local if (node['local'] if node else hop == 'local') else lambda path, **kwargs: self.remote(node['source'] if node else item['source'], path, **kwargs)
        value = request('/v1/routes')
        if not isinstance(value, dict) or type(value.get('revision')) is not int or not isinstance(value.get('items'), list):
            raise ChainError('Список маршрутов не получен', 503)
        return request, value

    @staticmethod
    def config(item, hop):
        if 'nodes' in item:
            index = int(hop[3:]); node = item['nodes'][index]
            following = item['nodes'][index + 1] if index + 1 < len(item['nodes']) else None
            return dict(transport=item['transport'], listen_port=node['listen_port'],
                        source_ip=item['nodes'][index-1]['ip'] if index else item['source_ip'],
                        target_ip=following['ip'] if following else item['target_ip'],
                        target_port=following['listen_port'] if following else item['target_port'])
        return dict(transport=item['transport'], listen_port=item['local_port'] if hop == 'local' else item['source_port'],
                    target_ip=item['target_ip'] if hop == 'local' else item['local_ip'],
                    target_port=item['target_port'] if hop == 'local' else item['local_port'])

    @staticmethod
    def route_id(item, hop): return 'light-chain-' + item['id'] + '-' + hop

    def observe(self, item, hop):
        request, inventory = self.inventory(item, hop)
        route = next((value for value in inventory['items'] if value.get('id') == self.route_id(item, hop)), None)
        if route and any(route.get(key) != value for key, value in self.config(item, hop).items()):
            raise ChainError('Маршрут цепочки изменён вне панели. Автоматическое изменение заблокировано.')
        return request, inventory, route

    def reconcile(self, item):
        item['hops'] = {}
        for hop in self.hop_names(item):
            try:
                _, _, route = self.observe(item, hop)
                snapshot = {key: route[key] for key in ('state', 'sent_bytes', 'received_bytes', 'sessions', 'errors') if key in route} if route else {'state': 'absent'}
                if route and isinstance(route.get('diagnostics'), dict):
                    snapshot.update({key: route['diagnostics'][key] for key in ('route_ref', 'return_state', 'last_error', 'last_error_at', 'no_return_sessions') if key in route['diagnostics']})
                item['hops'][hop] = snapshot
            except (ChainError, OSError, ValueError): item['hops'][hop] = {'state': 'unknown'}
        states = [value['state'] for value in item['hops'].values()]
        if 'unknown' in states: item['state'] = 'unknown'
        elif item['action'] == 'enable' and all(value == 'listening' for value in states): item['state'] = 'ready'
        elif item['action'] in ('disable', 'delete') and all(value == 'absent' for value in states): item['state'] = 'deleted' if item['action'] == 'delete' else 'disabled'
        else: item['state'] = 'partial'
        item['checked_at'] = datetime.now(timezone.utc).isoformat()
        return item

    def apply(self, data, item):
        order = list(reversed(self.hop_names(item))) if item['action'] == 'enable' else self.hop_names(item)
        for hop in order:
            try:
                request, inventory, route = self.observe(item, hop)
                desired = item['action'] == 'enable'
                if desired and route or not desired and route is None: continue
                method = 'PUT' if desired else 'DELETE'
                path = '/v1/routes/' + self.route_id(item, hop)
                item['state'] = 'pending'; item['step'] = hop
                self.save(data)  # Durable intent precedes each single write.
                started = time.monotonic()
                try: request(path, method=method, body=self.config(item, hop) if desired else None, revision=inventory['revision'])
                except (ChainError, OSError, ValueError):
                    _, _, observed = self.observe(item, hop)
                    if (desired and (not observed or observed.get('state') != 'listening')) or (not desired and observed):
                        raise ChainError('Результат перехода не подтверждён. Проверьте цепочку перед новой командой.', 503)
                diagnostic_logs.record_event(self.path.parent, dict(request_id=item['operation_id'], method=method,
                    route='/relay-chain/' + hop, component='relay-agent', consumer_id='chain_' + item['id'], status=200,
                    duration_ms=round((time.monotonic() - started) * 1000, 1)))
            except (ChainError, OSError, ValueError) as error:
                item['error'] = str(error) if isinstance(error, ChainError) else 'Переход недоступен'
                break
        self.reconcile(item)
        if item['state'] == 'deleted':
            item.pop('source', None)
            for node in item.get('nodes', []): node.pop('source', None)
        self.save(data)
        diagnostic_logs.record_event(self.path.parent, dict(request_id=item['operation_id'], method=item['action'],
            route='/relay-chain/result', component='relay-agent', consumer_id='chain_' + item['id'],
            status=503 if item['state'] == 'unknown' else 409 if item['state'] == 'partial' else 200, state=item['state']))
        return self.public(item)

    def create(self, identity, value):
        if 'nodes' in value: return self.create_multi(identity, value)
        if not re.fullmatch(r'[0-9a-f]{32}', identity): raise ChainError('Некорректный номер цепочки', 422)
        with LOCK:
            data = self.load()
            intent = hashlib.sha256(json.dumps(value, sort_keys=True).encode()).hexdigest()
            if identity in data['items']:
                if data['items'][identity].get('intent_sha256') != intent: raise ChainError('Номер цепочки уже используется другой конфигурацией')
                return self.public(data['items'][identity])
            if len(data['items']) >= 128: raise ChainError('Лимит сохранённых цепочек достигнут')
            source = source_settings(value.get('source'))
            name, transport = value.get('name'), value.get('transport')
            if not isinstance(name, str) or not 1 <= len(name.strip()) <= 64 or transport not in ('tcp', 'udp'):
                raise ChainError('Укажите название и TCP/UDP', 422)
            for key, low, high in (('source_port', 20000, 20999), ('local_port', 20000, 20999), ('target_port', 1, 65535)):
                if type(value.get(key)) is not int or not low <= value[key] <= high: raise ChainError('Порт вне допустимого диапазона', 422)
            local_ip = public_ipv4(urlsplit(self.connection()['agent_url']).hostname)
            target = public_ipv4(value.get('target_ip'))
            if target == local_ip or urlsplit(source['agent_url']).hostname in (local_ip, target): raise ChainError('Циклическая цепочка запрещена', 422)
            local_status = self.local('/v1/status')
            remote_status = self.remote(source, '/v1/status')
            if local_status.get('security', {}).get('controller_ip') != target:
                raise ChainError('Назначение должно совпадать с привязанным управляющим сервером этого Agent')
            if remote_status.get('security', {}).get('controller_ip') != local_ip:
                raise ChainError('Другой Agent должен быть привязан к этой панели. Сначала подключите его к этому VPS.')
            if local_status.get('enabled') is not True or remote_status.get('enabled') is not True:
                raise ChainError('Пересылка должна быть включена на обоих Agent')
            if value.get('revision') != local_status.get('revision'): raise ChainError('Состояние Agent изменилось. Обновите страницу.')
            item = dict(id=identity, name=name.strip(), transport=transport, source=source, source_url=source['agent_url'],
                        local_ip=local_ip, target_ip=target, target_port=value['target_port'], source_port=value['source_port'],
                        local_port=value['local_port'], revision=1, operation_id=identity, action='enable', state='pending', hops={}, error='')
            item['intent_sha256'] = intent
            for hop in ('local', 'source'):
                if self.observe(item, hop)[2]: raise ChainError('Идентификатор маршрута уже занят')
            data['items'][identity] = item
            self.save(data)
            return self.apply(data, item)

    def create_multi(self, identity, value):
        if not re.fullmatch(r'[0-9a-f]{32}', identity): raise ChainError('Некорректный номер цепочки', 422)
        with LOCK:
            data = self.load()
            intent = hashlib.sha256(json.dumps(value, sort_keys=True).encode()).hexdigest()
            if identity in data['items']:
                if data['items'][identity].get('intent_sha256') != intent: raise ChainError('Номер цепочки уже занят')
                return self.public(data['items'][identity])
            if len(data['items']) >= 128: raise ChainError('Лимит сохранённых цепочек достигнут')
            raw_nodes = value.get('nodes')
            if not isinstance(raw_nodes, list) or not 1 <= len(raw_nodes) <= 4: raise ChainError('Нужно от 1 до 4 Agent; последнее звено — назначение', 422)
            name, transport = value.get('name'), value.get('transport')
            if not isinstance(name, str) or not 1 <= len(name.strip()) <= 64 or transport not in ('tcp', 'udp'): raise ChainError('Укажите название и TCP/UDP', 422)
            target, source_ip = public_ipv4(value.get('target_ip')), public_ipv4(value.get('source_ip'))
            if type(value.get('target_port')) is not int or not 1 <= value['target_port'] <= 65535: raise ChainError('Некорректный порт назначения', 422)
            controller = public_ipv4(urlsplit(self.connection()['agent_url']).hostname)
            nodes = []
            for raw in raw_nodes:
                if not isinstance(raw, dict) or type(raw.get('listen_port')) is not int or not 20000 <= raw['listen_port'] <= 20999: raise ChainError('Порт Agent: 20000–20999', 422)
                local = raw.get('local') is True
                source = None if local else source_settings(raw.get('source'))
                ip = controller if local else public_ipv4(urlsplit(source['agent_url']).hostname)
                if ip in [node['ip'] for node in nodes] or ip in (target, source_ip): raise ChainError('Повторы узлов и циклы запрещены', 422)
                nodes.append(dict(local=local, ip=ip, listen_port=raw['listen_port'], source=source))
            # Complete preflight before persisting intent or sending the first route write.
            for index, node in enumerate(nodes):
                status = self.local('/v1/status') if node['local'] else self.remote(node['source'], '/v1/status')
                if 'source-restricted-routes-v1' not in status.get('capabilities', []): raise ChainError(f'Agent {index+1}: требуется версия с поддержкой ограничения источника')
                if status.get('enabled') is not True: raise ChainError(f'Agent {index+1}: пересылка выключена')
                if not node['local'] and status.get('security', {}).get('controller_ip') != controller: raise ChainError(f'Agent {index+1}: сначала привяжите его к этой панели')
                if node['local'] and not status.get('security', {}).get('controller_ip'): raise ChainError(f'Agent {index+1}: нет привязки управляющего сервера')
            item = dict(id=identity, name=name.strip(), transport=transport, nodes=nodes, source_ip=source_ip,
                        target_ip=target, target_port=value['target_port'], revision=1, operation_id=identity,
                        action='enable', state='pending', hops={}, error='', intent_sha256=intent)
            for hop in self.hop_names(item):
                if self.observe(item, hop)[2]: raise ChainError('Идентификатор маршрута уже занят')
            data['items'][identity] = item; self.save(data)
            return self.apply(data, item)

    def read(self, identity=None, include_deleted=False):
        with LOCK:
            data = self.load()
            if identity is None: return {'items': [self.public(item) for item in data['items'].values() if include_deleted or item['state'] != 'deleted']}
            if identity not in data['items']: raise ChainError('Цепочка не найдена', 404)
            item = data['items'][identity]
            if item['state'] != 'deleted':
                self.reconcile(item); self.save(data)
            return self.public(item)

    def action(self, identity, value):
        with LOCK:
            data = self.load()
            if identity not in data['items']: raise ChainError('Цепочка не найдена', 404)
            item = data['items'][identity]
            operation = value.get('operation_id')
            if not isinstance(operation, str) or not re.fullmatch(r'[0-9a-f]{32}', operation) or value.get('action') not in ('enable', 'disable', 'delete'):
                raise ChainError('Некорректная команда', 422)
            if operation == item['operation_id']:
                if value['action'] != item['action']: raise ChainError('Номер операции уже занят')
                return self.public(item)
            if value.get('revision') != item['revision']: raise ChainError('Цепочка изменена. Обновите состояние.')
            if item['state'] == 'deleted': raise ChainError('Цепочка удалена. Создайте новую цепочку.')
            item.update(revision=item['revision'] + 1, operation_id=operation, action=value['action'], state='pending', error='')
            self.save(data)
            return self.apply(data, item)
