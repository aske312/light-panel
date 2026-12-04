import hashlib
import json
from pathlib import Path
import sys
import tempfile
import unittest
from unittest.mock import patch

sys.path.insert(0, str(Path(__file__).resolve().parents[1] / 'api'))
import relay_chains as chains


class Node:
    def __init__(self, controller, trace, label):
        self.controller, self.trace, self.label = controller, trace, label
        self.revision = 0
        self.routes = {}
        self.lose_response = False
        self.unavailable = False

    def request(self, path, *, method='GET', body=None, revision=None):
        if self.unavailable: raise chains.ChainError('fixture unavailable', 503)
        if path == '/v1/status':
            return dict(revision=self.revision, enabled=True, capabilities=['source-restricted-routes-v1'], security=dict(controller_ip=self.controller))
        if path == '/v1/routes': return dict(revision=self.revision, items=[dict(value) for value in self.routes.values()])
        identity = path.rsplit('/', 1)[-1]
        if revision != self.revision: raise chains.ChainError('Revision changed', 409)
        if method == 'PUT':
            if body['target_ip'] != self.controller and not body.get('source_ip'): raise chains.ChainError('Forbidden destination', 403)
            if any(value['listen_port'] == body['listen_port'] and value['transport'] == body['transport'] for value in self.routes.values()):
                raise chains.ChainError('Listener occupied', 409)
            self.routes[identity] = {**body, 'id': identity, 'state': 'listening'}
        elif method == 'DELETE': self.routes.pop(identity, None)
        else: raise AssertionError(method)
        self.revision += 1
        self.trace.append((self.label, method, identity))
        if self.lose_response:
            self.lose_response = False
            raise chains.ChainError('Lost acknowledgement', 503)
        return {'revision': self.revision}


class ChainTests(unittest.TestCase):
    def setUp(self):
        self.temp = tempfile.TemporaryDirectory()
        self.addCleanup(self.temp.cleanup)
        self.trace = []
        self.local = Node('1.1.1.1', self.trace, 'local')
        self.source = Node('8.8.8.8', self.trace, 'source')
        self.manager = chains.Chains(self.temp.name, self.local.request, lambda: {'agent_url': 'https://8.8.8.8:9443'},
                                     lambda _source, path, **kwargs: self.source.request(path, **kwargs))
        self.identity = 'a' * 32
        self.value = dict(name='Fixture chain', transport='tcp', source={'agent_url': 'https://9.9.9.9:9443', 'certificate_sha256': '0'*64, 'token': 'fixture_token_'+'s'*40},
                          source_port=20000, local_port=20001, target_ip='1.1.1.1', target_port=443, revision=0)

    def action(self, state, operation):
        item = self.manager.read(self.identity)
        return self.manager.action(self.identity, dict(action=state, operation_id=operation*32, revision=item['revision']))

    def test_create_orders_hops_keeps_secrets_private_and_is_idempotent(self):
        result = self.manager.create(self.identity, self.value)
        self.assertEqual(result['state'], 'ready')
        self.assertEqual([row[:2] for row in self.trace], [('local', 'PUT'), ('source', 'PUT')])
        self.assertNotIn(self.value['source']['token'], json.dumps(result))
        self.assertNotIn('source', self.manager.load()['items'][self.identity]['hops'].get('local', {}))
        self.assertEqual(self.manager.create(self.identity, self.value), result)
        self.assertEqual(len(self.trace), 2)
        with self.assertRaises(chains.ChainError): self.manager.create(self.identity, {**self.value, 'target_port': 444})
        self.assertEqual(len(self.trace), 2)

    def test_lost_write_reads_actual_state_without_replaying(self):
        self.local.lose_response = self.source.lose_response = True
        result = self.manager.create(self.identity, self.value)
        self.assertEqual(result['state'], 'ready')
        self.assertEqual(len(self.trace), 2)

    def test_pause_resume_delete_preserve_unrelated_routes_and_receipt(self):
        created = self.manager.create(self.identity, self.value)
        self.local.routes['unrelated'] = dict(id='unrelated', listen_port=20020, transport='tcp', target_ip='1.1.1.1', target_port=22, state='listening')
        disabled = self.action('disable', 'b')
        self.assertEqual(disabled['state'], 'disabled')
        self.assertEqual([row[:2] for row in self.trace[2:]], [('source', 'DELETE'), ('local', 'DELETE')])
        self.assertIn('unrelated', self.local.routes)
        self.assertEqual(self.action('enable', 'c')['state'], 'ready')
        deleted = self.action('delete', 'd')
        self.assertEqual(deleted['state'], 'deleted')
        self.assertEqual(self.manager.read()['items'], [])
        before = len(self.trace)
        self.assertEqual(self.manager.action(self.identity, {'action':'delete', 'operation_id':'d'*32, 'revision':created['revision']}), deleted)
        self.assertEqual(before, len(self.trace))

    def test_foreign_binding_stale_revision_cycles_and_invalid_ports_make_no_writes(self):
        cases = [{**self.value, 'target_ip':'8.8.8.8'}, {**self.value, 'target_ip':'9.9.9.9'},
                 {**self.value, 'target_ip':'192.168.1.1'}, {**self.value, 'revision': 20},
                 {**self.value, 'source_port': True}, {**self.value, 'source_port': 443}]
        for value in cases:
            with self.subTest(value={key: value[key] for key in ('target_ip', 'revision', 'source_port')}), self.assertRaises(chains.ChainError):
                self.manager.create(self.identity, value)
        self.source.controller = '4.4.4.4'
        with self.assertRaises(chains.ChainError): self.manager.create(self.identity, self.value)
        self.assertEqual(self.trace, [])

    def test_partial_apply_and_failed_read_remain_visible_and_recoverable(self):
        self.source.routes['occupied'] = dict(id='occupied', listen_port=20000, transport='tcp', target_ip='8.8.8.8', target_port=22)
        result = self.manager.create(self.identity, self.value)
        self.assertEqual(result['state'], 'partial')
        self.assertIn('occupied', self.source.routes)
        self.source.unavailable = True
        self.assertEqual(self.manager.read(self.identity)['state'], 'unknown')
        self.source.unavailable = False
        self.source.routes.pop('occupied')
        self.assertEqual(self.action('enable', 'b')['state'], 'ready')

    def test_changed_owned_route_is_not_deleted(self):
        self.manager.create(self.identity, self.value)
        route = next(iter(self.source.routes.values()))
        route['target_port'] = 9999
        self.assertEqual(self.action('delete', 'b')['state'], 'unknown')
        self.assertTrue(self.source.routes)

    def test_corrupt_storage_blocks_operations(self):
        self.manager.path.write_text('{broken')
        with self.assertRaises(chains.ChainError): self.manager.create(self.identity, self.value)
        self.assertEqual(self.trace, [])

    def test_remote_transport_rejects_ssrf_and_pins_before_authorization(self):
        for url in ('http://9.9.9.9:9443', 'https://127.0.0.1:9443', 'https://169.254.169.254:9443', 'https://example.com:9443', 'https://9.9.9.9:9443/?token=x'):
            with self.assertRaises(chains.ChainError): chains.source_settings({**self.value['source'], 'agent_url':url})
        with patch.object(chains.http.client, 'HTTPSConnection') as constructor:
            connection = constructor.return_value
            connection.sock.getpeercert.return_value = b'fixture certificate'
            with self.assertRaises(chains.ChainError): chains.remote_request(self.value['source'], '/v1/status')
            connection.request.assert_not_called()
            connection.getresponse.return_value.status = 200
            connection.getresponse.return_value.read.return_value = b'{"ready":true}'
            source = {**self.value['source'], 'certificate_sha256': hashlib.sha256(b'fixture certificate').hexdigest()}
            self.assertEqual(chains.remote_request(source, '/v1/status'), {'ready':True})
            self.assertTrue(connection.request.call_args.kwargs['headers']['Authorization'].startswith('Bearer '))


if __name__ == '__main__': unittest.main()
