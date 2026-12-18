import { test } from 'node:test';
import assert from 'node:assert/strict';
import { menuCandidates, providerSite, unambiguousCandidate } from '../dist/calendar/discovery.js';

test('provider menu exposes only safe explicit public team slugs', () => {
  const menu = {teamPicker:{children:[
    {type:'site',name:'Team 11 (U16)',url:'Example11'},
    {type:'site',name:'Team 12 (U15)',url:'Example12'},
    {type:'site',name:'Private or unsafe',url:'https://example.test/secret?token=abc'},
    {type:'externalLink',name:'Not a team',url:'ExampleOther'}
  ]}};
  const candidates = menuCandidates(menu);
  assert.equal(candidates.length, 2);
  assert.equal(unambiguousCandidate({team:'Example HC',league:'U16P Grundserie'}, candidates).url,'https://cal.laget.se/Example11.ics');
  assert.equal(unambiguousCandidate({team:'Example HC',league:'U15P Grundserie'}, candidates).url,'https://cal.laget.se/Example12.ics');
  assert.equal(unambiguousCandidate({team:'Example HC Blå',league:'U16P Grundserie'}, candidates),undefined);
  assert.equal(unambiguousCandidate({team:'Example HC',league:'U16F Grundserie'}, candidates),undefined);
  assert.equal(unambiguousCandidate({team:'Example HC',league:'U16P'}, [...candidates,{name:'Team B U16',url:'https://cal.laget.se/Another.ics'}]),undefined);
});

test('club website metadata must identify the expected club and provider', () => {
  const html = '<script src="https://g-content.laget.se/Public/Frontend/test.js"></script><script>window.trackingData = {"site":{"siteId":"123","siteName":"Example Hockey"}};</script>';
  assert.equal(providerSite(html,'Example HC'),'123');
  assert.equal(providerSite(html,'Another HC'),undefined);
  assert.equal(providerSite(html.replace('g-content.laget.se','other.test'),'Example HC'),undefined);
});
