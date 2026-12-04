import importlib.util
import json
from pathlib import Path
import sys
import tempfile
import unittest
from unittest.mock import patch
from fastapi.testclient import TestClient

spec = importlib.util.spec_from_file_location('relay_light_api', Path(__file__).resolve().parents[1] / 'api/main.py')
api = importlib.util.module_from_spec(spec)
sys.modules[spec.name] = api
spec.loader.exec_module(api)


class RelayLightAPITests(unittest.TestCase):
    def test_connection_and_local_reads_use_the_saved_api_port(self):
        import json
        import ssl
        with tempfile.TemporaryDirectory() as folder:
            root = Path(folder)
            (root/'config.json').write_text(json.dumps({'public_ip':'8.8.8.8','api_port':19443}))
            (root/'token').write_text('fixture-secret')
            (root/'server.crt').write_text(ssl.DER_cert_to_PEM_cert(b'fixture'))
            self.assertEqual(api.relay_agent.connection(root)['agent_url'], 'https://8.8.8.8:19443')
            with patch.object(api.relay_agent.ssl,'create_default_context'), patch.object(api.relay_agent.urllib.request,'urlopen') as open_url:
                open_url.return_value.__enter__.return_value.read.return_value = b'{"ready":true}'
                self.assertEqual(api.relay_agent.local_request('/v1/status',root), {'ready':True})
                self.assertEqual(open_url.call_args.args[0].full_url, 'https://127.0.0.1:19443/v1/status')
        for port in (True, '9443', 443, 20000, 70000):
            with self.subTest(port=port), self.assertRaises(ValueError):
                api.relay_agent.api_port({'api_port':port})

    def test_relay_reservations_block_new_direct_aliases_even_without_a_listener(self):
        import awg_ports
        import protocol_ports
        with patch.object(awg_ports.platform, 'system', return_value='Linux'), patch.object(awg_ports, 'relay_reserved_port', return_value=True), \
             patch.object(protocol_ports, 'relay_reserved_port', return_value=True):
            awg = api.awg_port_manager()
            direct = api.protocol_port_manager('xray')
            self.assertEqual(awg.status(20001)['status'], 'occupied')
            self.assertEqual(direct.status(20001)['status'], 'occupied')
            with self.assertRaises(awg_ports.PortError):
                with awg.reserve(20001): pass
            with self.assertRaises(awg_ports.PortError):
                with direct.reserve(20001): pass

    def test_light_endpoints_require_panel_auth_and_do_not_reuse_relay_token(self):
        client = TestClient(api.app)
        for method, path in [('GET', '/api/relay-agent'), ('POST', '/api/relay-agent/credentials'), ('POST', '/api/relay-agent/token/rotate'),
                             ('GET', '/api/relay-agent/activation/'+'a'*32), ('PUT', '/api/relay-agent/activation/'+'a'*32)]:
            for headers in ({}, {'Authorization': 'Bearer relay-token'}):
                self.assertEqual(client.request(method, path, headers=headers).status_code, 401)

    def test_status_excludes_secret_but_explicit_reveal_is_uncached(self):
        client = TestClient(api.app)
        with tempfile.TemporaryDirectory() as folder:
            root = Path(folder)
            (root/'config.json').write_text('{}')
            def connection(reveal=False):
                value = {'agent_url': 'https://8.8.8.8:9443', 'certificate_sha256': 'a'*64}
                if reveal: value['token'] = 'relay-only-secret'
                return value
            with patch.object(api, 'ADMIN_PASSWORD', 'panel-password'), patch.object(api, 'ADMIN_USER', 'admin'), \
                 patch.object(api.relay_agent, 'CONFIG_DIR', root), patch.object(api.relay_agent, 'connection', side_effect=connection), \
                 patch.object(api.relay_agent, 'local_request', return_value={'items': []}):
                result = client.get('/api/relay-agent', auth=('admin','panel-password'))
                self.assertEqual(result.status_code, 200)
                self.assertNotIn('token', result.json())
                result = client.post('/api/relay-agent/credentials', auth=('admin','panel-password'))
                self.assertEqual(result.json()['token'], 'relay-only-secret')
                self.assertEqual(result.headers['cache-control'], 'no-store')

    def test_public_status_excludes_nested_secrets_and_requires_one_revision(self):
        status = {'revision': 7, 'enabled': False, 'token': 'secret', 'capabilities': ['activation-v1'],
                  'security': {'state': 'ready', 'controller_ip': '8.8.8.8', 'token': 'secret'},
                  'updates': {'enabled': True, 'channel': 'agent', 'token': 'secret'}}
        routes = {'revision': 7, 'items': [{'id': 'route', 'state': 'disabled', 'sessions': 0, 'auth': {'password': 'secret'}}]}
        result = api.relay_agent.public_status(status, routes)
        self.assertNotIn('secret', json.dumps(result))
        self.assertFalse(result['enabled'])
        self.assertEqual(result['items'][0]['state'], 'disabled')
        with self.assertRaises(ValueError):
            api.relay_agent.public_status(status, {**routes, 'revision': 8})

    def test_unavailable_routes_are_not_reported_as_confirmed_empty(self):
        with tempfile.TemporaryDirectory() as folder:
            root = Path(folder)
            (root/'config.json').write_text('{}')
            with patch.object(api.relay_agent, 'CONFIG_DIR', root), patch.object(api.relay_agent, 'connection', return_value={}), \
                 patch.object(api.relay_agent, 'local_request', side_effect=[{'revision': 2}, OSError('fixture')]):
                result = api.relay_agent_status().body
                self.assertFalse(json.loads(result)['routes_available'])
                self.assertFalse(json.loads(result)['active'])

    def test_activation_bridge_preserves_revision_operation_and_secret_boundary(self):
        identity = 'a'*32
        change = api.RelayActivationChange(enabled=False, revision=3)
        receipt = {'id': identity, 'state': 'applied', 'enabled': False, 'observed_enabled': False, 'revision': 5, 'token': 'secret'}
        with patch.object(api.relay_agent, 'local_request', side_effect=[{'capabilities': ['activation-v1']}, receipt]) as request:
            response = api.relay_agent_activate(identity, change)
            self.assertEqual(response.headers['cache-control'], 'no-store')
            self.assertNotIn('secret', response.body.decode())
            self.assertEqual(request.call_args.args, ('/v1/activation/'+identity,))
            self.assertEqual(request.call_args.kwargs, {'method': 'PUT', 'body': {'enabled': False}, 'revision': 3})
        with patch.object(api.relay_agent, 'local_request', return_value=receipt) as request:
            api.relay_agent_activation_status(identity)
            self.assertEqual(request.call_count, 1)
            self.assertEqual(request.call_args.kwargs['method'], 'GET')

    def test_activation_rejects_bad_input_unsupported_agents_and_does_not_retry_lost_writes(self):
        identity = 'a'*32
        change = api.RelayActivationChange(enabled=True, revision=3)
        with patch.object(api.relay_agent, 'local_request') as request:
            with self.assertRaises(api.HTTPException) as error:
                api.relay_agent_activate('../bad', change)
            self.assertEqual(error.exception.status_code, 422)
            request.assert_not_called()
        for value in ({'enabled': 'false', 'revision': 3}, {'enabled': True, 'revision': True}, {'enabled': True, 'revision': -1}):
            with self.assertRaises(ValueError): api.RelayActivationChange(**value)
        with patch.object(api.relay_agent, 'local_request', return_value={'capabilities': []}) as request:
            with self.assertRaises(api.HTTPException) as error: api.relay_agent_activate(identity, change)
            self.assertEqual(error.exception.status_code, 409)
            self.assertEqual(request.call_count, 1)
        with patch.object(api.relay_agent, 'local_request', side_effect=[{'capabilities': ['activation-v1']}, OSError('lost')]) as request:
            with self.assertRaises(api.HTTPException) as error: api.relay_agent_activate(identity, change)
            self.assertEqual(error.exception.status_code, 503)
            self.assertEqual(request.call_count, 2)


if __name__ == '__main__': unittest.main()
