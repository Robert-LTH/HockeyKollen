from pathlib import Path
from tempfile import TemporaryDirectory
import unittest

import refresh
import refresh_history
from swehockey.common import clean, write_json


class RefreshTests(unittest.TestCase):
    def test_output_paths(self):
        dist = Path(__file__).resolve().parents[1] / 'dist'
        self.assertEqual(refresh.OUTPUT, dist / 'index-data.json')
        self.assertEqual(refresh_history.HISTORY, dist / 'player-history')

    def test_clean_team_name(self):
        self.assertEqual(clean(' <b>Åmål</b> &amp;\n  IF '), 'Åmål & IF')

    def test_replace_json(self):
        with TemporaryDirectory() as directory:
            path = Path(directory) / 'teams.json'
            path.write_text('[]', encoding='utf-8')
            write_json(path, ['Åmål', 'Malmö'])
            self.assertEqual(path.read_bytes(), '["Åmål","Malmö"]'.encode())
            self.assertFalse(path.with_suffix('.tmp').exists())
