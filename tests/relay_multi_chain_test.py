import json
import tempfile
import unittest
from relay_chains_test import Node, chains


class MultiChainTests(unittest.TestCase):
    def setUp(self):
        self.temp = tempfile.TemporaryDirectory(); self.addCleanup(self.temp.cleanup)
        self.trace = []
        self.ips = ['8.8.8.8', '1.1.1.1', '9.9.9.9', '208.67.222.222']
        self.nodes = {ip: Node('8.8.8.8', self.trace, ip) for ip in self.ips}
        self.manager = chains.Chains(self.temp.name, self.nodes[self.ips[0]].request, lambda: {'agent_url':'https://8.8.8.8:9443'},
            lambda source, path, **kwargs: self.nodes[chains.urlsplit(source['agent_url']).hostname].request(path, **kwargs))
        self.value = dict(name='Five links', transport='udp', source_ip='4.2.2.1', target_ip='4.2.2.2', target_port=443,
            nodes=[dict(local=index == 0, listen_port=20000+index,
                source=dict(agent_url=f'https://{ip}:9443', certificate_sha256='0'*64, token='fixture_private_'+'s'*40)) for index,ip in enumerate(self.ips)])

    def test_four_agents_and_exit_apply_from_exit_and_disable_from_entry(self):
        result = self.manager.create('a'*32, self.value)
        self.assertEqual(result['state'], 'ready')
        self.assertEqual([row[0] for row in self.trace], list(reversed(self.ips)))
        self.assertNotIn('fixture_private_', json.dumps(result))
        for index, ip in enumerate(self.ips):
            route = next(iter(self.nodes[ip].routes.values()))
            self.assertEqual(route['source_ip'], self.ips[index-1] if index else '4.2.2.1')
            self.assertEqual(route['target_ip'], self.ips[index+1] if index < 3 else '4.2.2.2')
        self.assertEqual(self.manager.action('a'*32, dict(action='disable', operation_id='b'*32, revision=result['revision']))['state'], 'disabled')
        self.assertEqual([row[0] for row in self.trace[4:]], self.ips)

    def test_invalid_length_cycles_binding_and_unsupported_agents_write_nothing(self):
        for nodes in ([], self.value['nodes']*2, self.value['nodes']+[self.value['nodes'][0]]):
            with self.assertRaises(chains.ChainError): self.manager.create('a'*32, {**self.value, 'nodes':nodes})
        for patch in (dict(source_ip='8.8.8.8'), dict(target_ip='1.1.1.1'), dict(source_ip='0.0.0.0')):
            with self.assertRaises(chains.ChainError): self.manager.create('a'*32, {**self.value, **patch})
        self.nodes['9.9.9.9'].controller='4.2.2.2'
        with self.assertRaises(chains.ChainError): self.manager.create('a'*32, self.value)
        self.assertEqual(self.trace, [])
        self.assertFalse(self.manager.path.exists())

    def test_lost_response_and_restart_preserve_receipts_and_owned_routes(self):
        self.nodes['9.9.9.9'].lose_response=True
        result=self.manager.create('a'*32,self.value)
        self.assertEqual(result['state'],'ready'); self.assertEqual(len(self.trace),4)
        self.assertEqual(self.manager.create('a'*32,self.value),result)
        restored=chains.Chains(self.temp.name,self.manager.local,self.manager.connection,self.manager.remote)
        result=restored.action('a'*32,dict(action='delete',operation_id='b'*32,revision=result['revision']))
        self.assertEqual(result['state'],'deleted')
        self.assertNotIn('fixture_private_',self.manager.path.read_text())
        for node in self.nodes.values(): node.unavailable=True
        self.assertEqual(restored.read('a'*32)['state'],'deleted')
        self.assertEqual(len(restored.read(include_deleted=True)['items']),1)
        with self.assertRaises(chains.ChainError): restored.action('a'*32,dict(action='enable',operation_id='c'*32,revision=result['revision']))


if __name__ == '__main__': unittest.main()
