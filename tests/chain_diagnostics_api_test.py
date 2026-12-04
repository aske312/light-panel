import json
import tempfile
import unittest
from pathlib import Path
from unittest.mock import patch
from fastapi.testclient import TestClient
from relay_agent_api_test import api


class ChainDiagnosticAPITests(unittest.TestCase):
    def setUp(self):
        self.client=TestClient(api.app)
        self.auth=('admin','fixture-panel-password')
        self.enterContext(patch.object(api,'ADMIN_USER',self.auth[0]))
        self.enterContext(patch.object(api,'ADMIN_PASSWORD',self.auth[1]))

    def test_all_new_operations_require_panel_credentials(self):
        with patch.object(api,'chain_manager') as manager, patch.object(api.relay_chains,'remote_request') as remote:
            for method,path in [('GET','/api/relay-agent/chains'),('GET','/api/relay-agent/chains/'+'a'*32),
                ('PUT','/api/relay-agent/chains/'+'a'*32),('POST','/api/relay-agent/chains/'+'a'*32+'/actions'),
                ('POST','/api/relay-agent/chain-source/probe'),('POST','/api/relay-agent/chain-source/bind'),('GET','/api/diagnostics/logs')]:
                result=self.client.request(method,path,json={})
                self.assertEqual(result.status_code,401)
                self.assertRegex(result.headers['x-request-id'],r'^[0-9a-f]{32}$')
            manager.assert_not_called();remote.assert_not_called()

    def test_source_probe_is_filtered_and_other_controller_cannot_be_rebound(self):
        source=dict(agent_url='https://9.9.9.9:9443',certificate_sha256='0'*64,token='fixture_secret_'+'s'*40)
        status=dict(version='fixture',enabled=True,token=source['token'],security=dict(state='ready',controller_ip='1.1.1.1',token=source['token']))
        with patch.object(api.relay_agent,'connection',return_value={'agent_url':'https://8.8.8.8:9443'}),patch.object(api.relay_chains,'remote_request',return_value=status) as remote:
            result=self.client.post('/api/relay-agent/chain-source/probe',json=source,auth=self.auth)
            self.assertEqual(result.status_code,200);self.assertFalse(result.json()['paired'])
            self.assertNotIn(source['token'],result.text);self.assertEqual(result.headers['cache-control'],'no-store')
            result=self.client.post('/api/relay-agent/chain-source/bind',json=source,auth=self.auth)
            self.assertEqual(result.status_code,409)
            self.assertTrue(all(call.kwargs.get('method','GET')=='GET' for call in remote.call_args_list))

    def test_request_events_never_include_query_body_or_credentials(self):
        with patch.object(api.platform,'system',return_value='Linux'),patch.object(api.diagnostic_logs,'record_event') as event:
            result=self.client.post('/api/relay-agent/chain-source/probe?secret=fixture-sensitive-query',json={'token':'fixture-sensitive-body'})
            self.assertEqual(result.status_code,401)
            value=event.call_args.args[1]
            self.assertEqual(value['status'],401)
            self.assertEqual(value['request_id'],result.headers['x-request-id'])
            self.assertNotIn('fixture-sensitive',json.dumps(value))
            self.assertNotIn('password',json.dumps(value))

    def test_validation_does_not_echo_rejected_input(self):
        result=self.client.post('/api/relay-agent/chain-source/private-fixture-token',json={'token':'secret-fixture-value'},auth=self.auth)
        self.assertEqual(result.status_code,422)
        self.assertNotIn('private-fixture-token',result.text);self.assertNotIn('secret-fixture-value',result.text)

    def test_unexpected_api_failure_has_a_correlatable_sanitized_response(self):
        with patch.object(api.platform,'system',return_value='Linux'),patch.object(api,'managed_services',side_effect=RuntimeError('private-fixture-secret')),patch.object(api.diagnostic_logs,'record_event') as event:
            result=self.client.get('/api/services',auth=self.auth)
            self.assertEqual(result.status_code,500)
            self.assertNotIn('private-fixture-secret',result.text)
            self.assertEqual(event.call_args.args[1]['request_id'],result.headers['x-request-id'])
            self.assertEqual(event.call_args.args[1]['exception'],'RuntimeError')

    def test_diagnostics_rejects_unknown_units_consumers_and_bad_filters(self):
        with tempfile.TemporaryDirectory() as folder,patch.object(api,'DATA_DIR',Path(folder)),patch.object(api,'read_clients',return_value=[]),patch.object(api.diagnostic_logs,'collect') as collect:
            for query,code in [('component=not-a-systemd-unit',422),('consumer=missing',404),('minutes=16',422),('request_id=bad',422)]:
                self.assertEqual(self.client.get('/api/diagnostics/logs?'+query,auth=self.auth).status_code,code)
            collect.assert_not_called()


if __name__=='__main__':unittest.main()
