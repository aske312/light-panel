"""Exercise signed immutable Agent delivery with a local Git repository."""
import base64
import importlib.util
import json
import os
from pathlib import Path
import subprocess
import tempfile
import unittest
from unittest.mock import patch

spec = importlib.util.spec_from_file_location('light_agent_source', Path(__file__).resolve().parents[1]/'scripts/agent-release-source.py')
source = importlib.util.module_from_spec(spec)
spec.loader.exec_module(source)


class AgentSourceTests(unittest.TestCase):
    @classmethod
    def setUpClass(cls):
        cls.keys = tempfile.TemporaryDirectory()
        cls.key = Path(cls.keys.name)/'signing.pem'
        subprocess.run(['openssl','genpkey','-algorithm','ED25519','-out',str(cls.key)], check=True, capture_output=True)
        cls.public = subprocess.check_output(['openssl','pkey','-in',str(cls.key),'-pubout'])

    @classmethod
    def tearDownClass(cls):
        cls.keys.cleanup()

    def setUp(self):
        self.temporary = tempfile.TemporaryDirectory()
        self.addCleanup(self.temporary.cleanup)
        self.root = Path(self.temporary.name)
        self.repository = self.root/'repository'
        self.repository.mkdir()
        self.git('init')
        self.git('config','user.name','Fixture')
        self.git('config','user.email','fixture@example.invalid')
        self.git('config','core.autocrlf','false')
        runtime = self.repository/'protocol-images'/'relay-agent'
        runtime.mkdir(parents=True)
        for name in source.FILES:
            (runtime/name).write_text('fixture\n', encoding='utf-8')
        (runtime/'manifest.json').write_text(json.dumps({'id':'relay-agent','version':'1.7.1','source_branch':'test-agent'}))
        (runtime/'install.sh').write_text('#!/bin/bash\nset -eu\nprintf "%s" "$RELAY_UPDATE_LOCKED" >"$INSTALL_MARKER"\n')
        scripts = self.repository/'scripts'
        scripts.mkdir()
        (scripts/'install-agent.sh').write_text('#!/bin/bash\nset -eu\nprintf "%s|%s|%s" "$VPS_CONTROL_BRANCH" "$RELAY_UPDATE_LOCKED" "$*" >"$INSTALL_MARKER"\n')
        self.git('add','.')
        self.git('commit','-m','Fixture release')
        self.value = {'version':'1.7.1','release_version':'v1.7.1','channel':'production',
                      'commit':self.git('rev-parse','HEAD').decode().strip(),
                      'tree':self.git('rev-parse','HEAD^{tree}').decode().strip(),
                      'digest':'sha256:'+'a'*64, 'delivery_format':'delta-v1', 'canonical_digest':'sha256:'+'b'*64}
        self.library = self.root/'installed'

    def git(self, *arguments):
        return source.git(self.repository, *arguments)

    def envelope(self, value=None):
        raw = json.dumps(self.value if value is None else value).encode()
        path = self.root/'metadata'
        path.write_bytes(raw)
        signature = subprocess.check_output(['openssl','pkeyutl','-sign','-rawin','-inkey',str(self.key),'-in',str(path)])
        return {'metadata':base64.b64encode(raw).decode(), 'signature':base64.b64encode(signature).decode()}

    def verified(self, value=None):
        with patch.object(source,'PUBLIC_KEY',self.public):
            return source.signed_metadata(self.envelope(value))

    def test_signed_delta_release_stages_full_files_for_first_install_and_preserves_existing_identity(self):
        identity = self.root/'config.json'
        identity.write_text('{"token":"fixture-secret","routes":["existing"]}')
        before = identity.read_bytes()
        for installed in (False, True):
            if installed:
                self.library.mkdir()
                (self.library/'manifest.json').write_text('{"version":"1.7.1"}')
            staged = source.stage(self.repository, self.root/str(installed), self.verified(), self.library)
            self.assertEqual({path.name for path in staged.iterdir()}, source.FILES)
            manifest = json.loads((staged/'manifest.json').read_text())
            self.assertEqual(manifest['source_branch'], 'agent')
            self.assertEqual(manifest['build_commit'], self.value['commit'])
            self.assertEqual(identity.read_bytes(), before)

    def test_mutable_branch_head_is_never_used_for_the_installation(self):
        original = (self.repository/'protocol-images/relay-agent/agent.py').read_bytes()
        (self.repository/'protocol-images/relay-agent/agent.py').write_text('unreleased code')
        self.git('add','.')
        self.git('commit','-m','Unreleased change')
        staged = source.stage(self.repository, self.root/'stage', self.verified(), self.library)
        self.assertEqual((staged/'agent.py').read_bytes(), original)

    def test_tampered_signature_test_channel_or_tree_fail_before_staging(self):
        envelope = self.envelope()
        envelope['signature'] = base64.b64encode(b'0'*64).decode()
        with patch.object(source,'PUBLIC_KEY',self.public), self.assertRaises(subprocess.CalledProcessError):
            source.signed_metadata(envelope)
        with self.assertRaises(ValueError):
            self.verified({**self.value,'channel':'test','release_version':'v1.7.1-rc.1'})
        destination = self.root/'rejected'
        with self.assertRaises(ValueError):
            source.stage(self.repository, destination, self.verified({**self.value,'tree':'0'*40}), self.library)
        self.assertFalse(destination.exists())

    def test_downgrade_and_wrong_manifest_are_rejected_before_staging(self):
        self.library.mkdir()
        (self.library/'manifest.json').write_text('{"version":"1.8.0"}')
        with self.assertRaisesRegex(ValueError,'Понижение'):
            source.stage(self.repository, self.root/'older', self.verified(), self.library)
        with self.assertRaisesRegex(ValueError,'Манифест'):
            source.stage(self.repository, self.root/'wrong', self.verified({**self.value,'version':'1.7.2','release_version':'v1.7.2'}), self.root/'absent')
        self.assertFalse((self.root/'older').exists())
        self.assertFalse((self.root/'wrong').exists())

    def test_missing_private_access_fails_without_public_fallback(self):
        with patch.object(source,'KEY_ROOT', self.root/'no-key'), patch.object(source,'git') as git:
            with self.assertRaisesRegex(ValueError,'Deploy keys'):
                source.fetch(self.root/'download')
            git.assert_not_called()

    def test_private_transport_pins_ssh_and_fetches_only_the_signed_commit(self):
        access = self.root/'access'
        access.mkdir()
        for name in ('agent-release-key','agent-release-known-hosts'):
            (access/name).write_text('fixture')
        calls = []
        def transport(repository, *arguments):
            calls.append(arguments)
            return b''
        envelope = json.dumps(self.envelope()).encode()
        expected = self.root/'verified'
        with patch.object(source,'KEY_ROOT',access), patch.object(source,'private_file') as check, \
             patch.object(source,'PUBLIC_KEY',self.public), patch.object(source,'git',side_effect=transport), \
             patch.object(source,'git_file',return_value=envelope), patch.object(source,'stage',return_value=expected) as stage:
            staged, value = source.fetch(self.root/'download')
        self.assertEqual(staged, expected)
        self.assertEqual(value['commit'],self.value['commit'])
        self.assertEqual(check.call_count,2)
        fetches = [call for call in calls if 'fetch' in call]
        self.assertEqual(len(fetches),2)
        self.assertEqual(fetches[-1][-1],self.value['commit'])
        self.assertIn('StrictHostKeyChecking=yes',fetches[0][1])
        self.assertIn('BatchMode=yes',fetches[0][1])
        self.assertIn(source.REPOSITORY,fetches[0])
        self.assertEqual(stage.call_args.args[2],value)

    def test_verified_install_and_standalone_wrapper_receive_lock_and_arguments(self):
        staged = source.stage(self.repository, self.root/'stage', self.verified(), self.library)
        marker = self.root/'installed-marker'
        with patch.dict(os.environ, {'INSTALL_MARKER':str(marker)}):
            source.install(staged,'install',[])
            self.assertEqual(marker.read_text(), '1')
            source.install(staged,'standalone',['--public-ip','8.8.8.8','--api-port','19443'])
            self.assertEqual(marker.read_text(), 'agent|1|--public-ip 8.8.8.8 --api-port 19443')

    def test_uninstall_stops_and_removes_all_managed_units_and_honors_data_preservation(self):
        script = (Path(__file__).resolve().parents[1]/'protocol-images/relay-agent/uninstall.sh').read_text(encoding='utf-8')
        stubs = '''
systemctl() { printf 'SERVICE:%s\\n' "$*"; }
rm() { printf 'REMOVE:%s\\n' "$*"; }
command() { if [[ "$*" == '-v ufw' ]]; then return 1; else builtin command "$@"; fi; }
'''
        units = {'agent.service','diagnostics.timer','diagnostics.service','update.path','update.timer',
                 'update.service','addresses.timer','addresses.service'}
        for preserve in ('0','1'):
            result = subprocess.run(['bash','-c',stubs+script], check=True, capture_output=True, text=True,
                                    env={**os.environ,'PRESERVE_COMPONENT_DATA':preserve})
            for unit in units:
                lines = result.stdout.splitlines()
                self.assertTrue(any(line.startswith('SERVICE:disable --now ') and 'vps-control-relay-'+unit in line for line in lines))
                self.assertTrue(any(line.startswith('REMOVE:-f ') and '/etc/systemd/system/vps-control-relay-'+unit in line for line in lines))
            self.assertEqual('REMOVE:-rf -- /etc/vps-control-relay-agent' in result.stdout, preserve == '0')


if __name__ == '__main__':
    unittest.main()
