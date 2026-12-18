import datetime as dt
import json
import unittest
from pathlib import Path
from tempfile import TemporaryDirectory
from swehockey.calendar_artifact import fresh_inventory, restore, trusted_runs

class ArtifactTests(unittest.TestCase):
    now = dt.datetime(2026, 12, 18, 12, tzinfo=dt.timezone.utc)
    repo = 'owner/repo'
    def inventory(self, days=0):
        return {'schemaVersion':1, 'season':2026, 'generatedAt':(self.now-dt.timedelta(days=days)).isoformat(),
                'coverage':{'found':1,'ambiguous':0,'unavailable':0,'deferred':0},
                'teams':{'roster':{'status':'found','candidates':[], 'verified':{'verified':True,'url':'https://cal.laget.se/example.ics'}}}}

    def run_record(self, run_id, **changes):
        return {'id':run_id,'status':'completed','conclusion':'success','event':'push','head_branch':'main',
                'head_repository':{'full_name':self.repo},'repository':{'full_name':self.repo},**changes}

    def test_age_schema_season_and_corruption(self):
        self.assertTrue(fresh_inventory(self.inventory(7),self.now))
        self.assertFalse(fresh_inventory(self.inventory(8),self.now))
        self.assertFalse(fresh_inventory(self.inventory(-1),self.now))
        self.assertFalse(fresh_inventory({**self.inventory(),'season':2025},self.now))
        self.assertFalse(fresh_inventory({**self.inventory(),'schemaVersion':2},self.now))
        self.assertFalse(fresh_inventory({**self.inventory(),'coverage':{}},self.now))
        self.assertFalse(fresh_inventory({'schemaVersion':1},self.now))

    def test_select_trusted_successful_main_and_preserve_original_bytes(self):
        runs = [self.run_record(9,event='pull_request'), self.run_record(8,head_repository={'full_name':'fork/repo'}),
                self.run_record(7),self.run_record(6),self.run_record(5)]
        self.assertEqual(list(trusted_runs({'workflow_runs':runs}, self.repo, 7)), [6,5])
        def api(args):
            return {'workflow_runs':runs} if 'workflows/' in args[0] else {'artifacts':[{'name':'public-calendar-address-index','expired':False,'size_in_bytes':500}]}
        fresh = json.dumps(self.inventory(3),indent=2).encode()
        def download(run_id, directory):
            (directory/'calendar-discovery.json').write_bytes(b'broken' if run_id==6 else fresh)
        with TemporaryDirectory() as directory:
            dest = Path(directory)/'calendar-discovery.json'
            restored = restore(self.repo,7,dest,api,download,self.now)
            self.assertEqual(restored,5)
            self.assertEqual(dest.read_bytes(),fresh)

if __name__ == '__main__':
    unittest.main()
