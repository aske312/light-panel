from datetime import datetime, timezone
import json
from pathlib import Path
import sys
import tempfile
import unittest
from types import SimpleNamespace
from unittest.mock import patch

sys.path.insert(0, str(Path(__file__).resolve().parents[1] / 'api'))
import diagnostic_logs as logs


class DiagnosticLogTests(unittest.TestCase):
    def test_redaction_and_consumer_correlation_happen_before_output(self):
        message = 'user=0123456789abcdef credential-value Bearer ABCDEFGH password="different" https://private.invalid/?key=secret'
        self.assertEqual(logs.consumer_matches(message, [{'id':'0123456789abcdef'}]), ['0123456789abcdef'])
        redacted = logs.redact(message, ['credential-value'])
        for secret in ('credential-value', 'ABCDEFGH', 'different', 'private.invalid', 'key=secret'): self.assertNotIn(secret, redacted)

    def test_journal_errors_are_not_empty_success_and_filters_use_registered_units(self):
        with tempfile.TemporaryDirectory() as root, patch.object(logs.subprocess, 'run', side_effect=FileNotFoundError()):
            value = logs.collect(root, {'xray':dict(unit='xray.service',name='Xray')}, [])
            self.assertEqual(value['sources']['journal'], 'unavailable')
            self.assertEqual(value['items'], [])
        stamp = str(int(datetime.now(timezone.utc).timestamp()*1000000))
        line = json.dumps(dict(__REALTIME_TIMESTAMP=stamp, _SYSTEMD_UNIT='xray.service', PRIORITY='3', MESSAGE='0123456789abcdef failed password=fixturepass'))
        with tempfile.TemporaryDirectory() as root, patch.object(logs.subprocess, 'run', return_value=SimpleNamespace(returncode=0, stdout=line)) as run:
            value = logs.collect(root, {'xray':dict(unit='xray.service',name='Xray')}, [{'id':'0123456789abcdef', 'name':'Fixture', 'protocol':'xray'}], consumer='0123456789abcdef')
            self.assertEqual(value['items'][0]['consumers'], ['0123456789abcdef'])
            self.assertNotIn('fixturepass', value['items'][0]['message'])
            self.assertEqual(value['issues'], {'xray':1})
            self.assertIn('xray.service', run.call_args.args[0])

    def test_api_events_are_bounded_and_exclude_payloads(self):
        with tempfile.TemporaryDirectory() as root, patch.object(logs, 'MAX_BYTES', 1):
            for index in range(5):
                self.assertTrue(logs.record_event(root, dict(request_id=str(index), component='api', route='/clients/{identity}', status=500, body='secret', headers='secret', query='secret')))
            files = list((Path(root)/'diagnostics').glob('api-events*'))
            self.assertEqual(len(files), 3)
            self.assertTrue(all('secret' not in path.read_text() for path in files))


if __name__ == '__main__': unittest.main()
