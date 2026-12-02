import importlib.util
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
        for method, path in [('GET', '/api/relay-agent'), ('POST', '/api/relay-agent/credentials'), ('POST', '/api/relay-agent/token/rotate')]:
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


if __name__ == '__main__': unittest.main()
