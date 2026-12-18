import json
import unittest
from swehockey.calendar_index import contact, candidate_matches, discover_club, run, safe_url

class PublicCalendarIndexTests(unittest.TestCase):
    def setUp(self):
        self.calls = []
        self.index = {
            'clubs': [['Testköpings HF','Skåne','/District/Test/Testkoping/ScheduleAndResults/Overview/123'],
                      ['Exempel HC','Skåne','/District/Test/Example/ScheduleAndResults/Overview/124']],
            'players': [['Test, Robin','Testköpings HF','U16P','F','/Teams/Info/TeamRoster/123#TST',1],
                        ['Test, Ann','Testköpings HF','U16P','F','/Teams/Info/TeamRoster/123#TST',2],
                        ['Test, Robin','Testköpings HF','U15P','F','/Teams/Info/TeamRoster/125#TST',1],
                        ['Exempel, Robin','Exempel HC','U16P','F','/Teams/Info/TeamRoster/124#EX',3]]
        }
    def fixture(self, url, method='GET'):
        self.calls.append((url,method))
        if url.endswith('/Contacts/123'):
            return url, '<div class="row"><div class="pageSubTitle"><h3>Testköpings HF</h3></div><div><h3>kontakt@testkoping.se</h3></div></div></div>'
        if url == 'https://testkoping.se/':
            return url, '<script src="https://g-content.laget.se/Public/Frontend/test.js"></script><script>window.trackingData = {"site":{"siteId":"123","siteName":"Testköping Hockey"}};</script>'
        if url.endswith('/frontpage/123/menu'):
            return url, json.dumps({'teamPicker':{'children':[{'type':'site','name':'U16','url':'Example16'},{'type':'site','name':'U15','url':'Example15'}]}})
        if url.endswith('/Contacts/124'):
            return url, '<div class="row"><div class="pageSubTitle"><h3>Exempel HC</h3></div><div><h3>kontakt@exempel.se</h3></div></div></div>'
        if url == 'https://exempel.se/':
            return 'https://www.svenskalag.se/exempel', '<title>Exempel Hockey</title><a href="/exempel-u16">U16</a><a href="/exempel-u15">U15</a>'
        if url == 'https://www.svenskalag.se/exempel-u16/kalender':
            return url, '<a href="webcal://cal.svenskalag.se/321">Prenumerera</a><a href="webcal://cal.svenskalag.se/321">Prenumerera</a>'
        if url.startswith(('https://cal.laget.se/', 'https://cal.svenskalag.se/')):
            self.assertEqual(method, 'HEAD', 'Never fetch calendar activities in the build-time address index')
            return url, 'text/calendar; charset=UTF-8'
        raise AssertionError('Unexpected URL ' + url)

    def test_inventory_deduplicates_club_and_validates_actual_public_feed_addresses(self):
        result, cache = run(self.index, {}, self.fixture)
        self.assertEqual(result['coverage'], {'found':3,'ambiguous':0,'unavailable':0,'deferred':0})
        values = list(result['teams'].values())
        self.assertEqual({value['verified']['url'] for value in values}, {
            'https://cal.laget.se/Example16.ics','https://cal.laget.se/Example15.ics','https://cal.svenskalag.se/321'})
        self.assertEqual(sum('/Contacts/' in url for url, _ in self.calls),2)
        self.assertTrue(all('players' not in value for value in values))
        self.calls.clear()
        second,_ = run(self.index,cache,self.fixture)
        self.assertEqual(second,result)
        self.assertEqual(self.calls,[])

    def test_budget_reports_deferred_and_no_guessing(self):
        result,cache = run(self.index,{},self.fixture,deadline=0)
        self.assertEqual(result['coverage']['deferred'],3)
        self.assertEqual(cache,{})
        self.assertEqual(self.calls,[])
        self.assertEqual(candidate_matches('U16P','Test HC',[{'name':'U16 A'},{'name':'U16 B'}]),[])
        with self.assertRaises(ValueError):
            safe_url('https://user:pass@svenskalag.se/x', public_dns=False)

if __name__ == '__main__':
    unittest.main()
