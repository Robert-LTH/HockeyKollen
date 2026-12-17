from pathlib import Path
from tempfile import TemporaryDirectory
import unittest
from unittest.mock import patch

import ensure_index
import refresh


class IndexTests(unittest.TestCase):
    def test_only_first_start_imports_and_only_writes_index(self):
        with TemporaryDirectory() as directory:
            output = Path(directory) / 'index-data.json'
            players = [('Test', 'Club', 'League', 'F', '/roster#T', '2000-01-01')] * 1000
            with patch.object(refresh, 'OUTPUT', output), \
                 patch.object(refresh, 'fetch', return_value='') as fetch, \
                 patch.object(refresh, 'read_districts', return_value=([('Club', 'Test', '/')] * 100, [])), \
                 patch.object(refresh, 'club_series', return_value=set()), \
                 patch.object(refresh, 'read_rosters', return_value=(players, set())):
                ensure_index.ensure_index()
                ensure_index.ensure_index()
                fetch.assert_called_once_with('/')
                self.assertEqual(list(output.parent.iterdir()), [output])
                self.assertNotIn('2000-01-01', output.read_text())
