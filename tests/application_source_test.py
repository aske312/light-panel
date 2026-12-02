"""Update discovery follows the standalone repository after a payload upgrade."""
import importlib.util
from pathlib import Path
import sys
import unittest
from unittest.mock import patch

spec = importlib.util.spec_from_file_location('light_source_api', Path(__file__).resolve().parents[1] / 'api/main.py')
api = importlib.util.module_from_spec(spec)
sys.modules[spec.name] = api
spec.loader.exec_module(api)


class ApplicationSourceTests(unittest.TestCase):
    def test_legacy_official_sources_move_to_light_without_changing_saved_configuration(self):
        for source in ('', 'https://github.com/aske312/vpsController',
                       'https://github.com/aske312/vpsController.git',
                       'git@github.com:aske312/vpsController.git',
                       'ssh://git@github.com/aske312/vpsController.git'):
            with self.subTest(source=source), patch.dict(api.os.environ, {'APP_REPOSITORY_URL':''}), \
                 patch.object(api.Path, 'exists', return_value=True), patch.object(api, 'run', return_value=source) as run:
                self.assertEqual(api.application_repository_url(), 'https://github.com/aske312/light-panel.git')
                self.assertEqual(run.call_count, 1)

    def test_custom_source_and_explicit_environment_override_are_preserved(self):
        custom = 'https://github.com/example/panel-fork.git'
        with patch.dict(api.os.environ, {'APP_REPOSITORY_URL':''}), \
             patch.object(api.Path, 'exists', return_value=True), patch.object(api, 'run', return_value=custom):
            self.assertEqual(api.application_repository_url(), custom)
        with patch.dict(api.os.environ, {'APP_REPOSITORY_URL':custom}), patch.object(api, 'run') as run:
            self.assertEqual(api.application_repository_url(), custom)
            run.assert_not_called()


if __name__ == '__main__':
    unittest.main()
