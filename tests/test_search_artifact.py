import datetime as dt
import json
import unittest
from pathlib import Path
from tempfile import TemporaryDirectory
from swehockey.search_artifact import fresh_index, stamp, restore, ARTIFACT

class SearchArtifactTests(unittest.TestCase):
    now = dt.datetime(2026, 12, 18, 12, tzinfo=dt.timezone.utc)
    repo = 'owner/repo'

    def index(self, hours=0):
        return {'updated':'2026-12-18', 'clubs':[['Test club', 'Region', '/path']] * 100,
                'players':[['Test Player', 'Test club', 'U16', 'F', '/roster#team', 1]] * 1000,
                'schemaVersion':1, 'season':2026,
                'generatedAt':(self.now-dt.timedelta(hours=hours)).isoformat()}

    def run_record(self, run_id, **changes):
        return {'id':run_id,'status':'completed','conclusion':'success','event':'push','head_branch':'main',
                'head_repository':{'full_name':self.repo},'repository':{'full_name':self.repo},**changes}

    def test_age_schema_season_and_structure(self):
        self.assertTrue(fresh_index(self.index(24), self.now))
        self.assertFalse(fresh_index(self.index(24.01), self.now))
        self.assertFalse(fresh_index(self.index(-1), self.now))
        self.assertFalse(fresh_index({**self.index(),'season':2025}, self.now))
        self.assertFalse(fresh_index({**self.index(),'schemaVersion':9}, self.now))
        self.assertFalse(fresh_index({**self.index(),'clubs':[]}, self.now))
        self.assertFalse(fresh_index({**self.index(),'players':[]}, self.now))

    def test_stamp_new_index(self):
        with TemporaryDirectory() as directory:
            dest = Path(directory)/'index-data.json'
            data = self.index()
            for key in ('schemaVersion', 'season', 'generatedAt'):
                del data[key]
            dest.write_text(json.dumps(data))
            stamp(dest, self.now)
            self.assertTrue(fresh_index(json.loads(dest.read_bytes()), self.now))

    def test_reuse_trusted_fresh_index_keeps_original_time(self):
        runs = [self.run_record(9,event='pull_request'), self.run_record(8,head_repository={'full_name':'fork/repo'}),
                self.run_record(7), self.run_record(6), self.run_record(5)]
        def api(args):
            return {'workflow_runs':runs} if 'workflows/' in args[0] else {'artifacts':[{'name':ARTIFACT,'expired':False,'size_in_bytes':500}]}
        fresh = json.dumps(self.index(12),indent=2).encode()
        def download(run_id, directory):
            (directory/'index-data.json').write_bytes(b'broken' if run_id==6 else fresh)
        with TemporaryDirectory() as directory:
            dest = Path(directory)/'index-data.json'
            self.assertEqual(restore(self.repo,7,dest,api,download,self.now),5)
            self.assertEqual(dest.read_bytes(),fresh)
