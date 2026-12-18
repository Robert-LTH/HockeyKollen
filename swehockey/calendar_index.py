"""Public provider/address inventory. No calendar activity contents are fetched."""
import concurrent.futures
import datetime as dt
import html
import ipaddress
import json
import re
import socket
import time
import unicodedata
from pathlib import Path
from zoneinfo import ZoneInfo
from urllib.error import HTTPError
from urllib.parse import urljoin, urlsplit
from urllib.request import HTTPRedirectHandler, Request, build_opener

from swehockey.common import OUTPUT, write_json

CACHE = Path('.cache/calendar-discovery.json')
DEST = OUTPUT.parent / 'data' / 'calendar-discovery.json'
TTL = 7 * 86400
MAX_WORKERS = 6
MAX_BYTES = 4 * 1024 * 1024
MAX_LINKS = 100
DEADLINE = 480
PROVIDERS = {'laget.se': 'laget-se', 'svenskalag.se': 'svenskalag',
             'sportadmin.se': 'sportadmin', 'heja.io': 'heja', 'heja.app': 'heja',
             '360player.com': '360player'}

def key(value):
    return ' '.join(re.findall(r'[a-z0-9]+', unicodedata.normalize('NFD', value).encode('ascii', 'ignore').decode().lower()))

def first(value):
    return key(value).split(' ')[0].removesuffix('s')

def clean(value):
    return ' '.join(html.unescape(re.sub(r'<[^>]+>', '', value)).split())

def provider(url):
    host = urlsplit(url).hostname or ''
    return next((name for domain, name in PROVIDERS.items() if host == domain or host.endswith('.' + domain)), None)

def safe_url(value, public_dns=True):
    url = urlsplit(value)
    if url.scheme != 'https' or not url.hostname or url.username or url.password or url.port or url.query or url.fragment:
        raise ValueError('Not a public HTTPS URL')
    if public_dns:
        addresses = socket.getaddrinfo(url.hostname, 443, type=socket.SOCK_STREAM)
        if not addresses or any(not ipaddress.ip_address(row[4][0]).is_global for row in addresses):
            raise ValueError('Non-public hostname')
    return value

class NoRedirect(HTTPRedirectHandler):
    def redirect_request(self, *args, **kwargs):
        return None

def fetch(url, method='GET'):
    """No credentials, no cookies, no arbitrary redirects, public DNS only."""
    opener = build_opener(NoRedirect())
    for _ in range(3):
        safe_url(url)
        try:
            request = Request(url, method=method, headers={'User-Agent': 'HockeyKollen-public-calendar-index/1.0'})
            with opener.open(request, timeout=8) as response:
                if method == 'HEAD':
                    return url, response.headers.get('Content-Type', '')
                data = response.read(MAX_BYTES + 1)
                if len(data) > MAX_BYTES:
                    raise ValueError('Response too large')
                return url, data.decode('utf-8', 'replace')
        except HTTPError as error:
            if error.code not in (301, 302, 307, 308):
                raise
            target = urljoin(url, error.headers.get('Location', ''))
            if not (provider(target) or urlsplit(target).hostname == 'www.' + (urlsplit(url).hostname or '')):
                raise ValueError('Unverified redirect')
            safe_url(target)
            url = target
    raise ValueError('Too many redirects')

def contact(html_text, team):
    # Federation groups contact details by an exact h3 team name and same row.
    for row in re.findall(r'<div class="row"><div class="pageSubTitle[^>]*>\s*<h3>(.*?)</h3>(.*?)</div></div></div>', html_text, re.S):
        if key(clean(row[0])) != key(team):
            continue
        direct = re.findall(r'href="(https://[^"]+)"', row[1])
        direct = [url for url in direct if provider(url) and not urlsplit(url).query]
        if len(set(direct)) == 1:
            return direct[0]
        domains = set(re.findall(r'@([a-z0-9.-]+\.[a-z]{2,})\b', clean(row[1]), re.I))
        stem = first(team)
        domains = [d.lower() for d in domains if len(stem) >= 4 and d.lower().replace('-', '').startswith(stem)]
        if len(set(domains)) == 1:
            return 'https://' + domains[0] + '/'
    return None

def laget_menu(page, team, fetcher):
    if '.laget.se/Public/Frontend/' not in page:
        return None
    match = re.search(r'window\.trackingData\s*=\s*(\{[\s\S]*?\});', page)
    if not match:
        return None
    site = json.loads(match[1])['site']
    if not re.fullmatch(r'\d+', str(site.get('siteId'))) or first(site.get('siteName', '')) != first(team):
        return None
    _, response = fetcher('https://www.laget.se/api2/frontpage/' + str(site['siteId']) + '/menu')
    menu = json.loads(response)
    result = {}
    def visit(item, depth=0):
        if depth > 8 or not isinstance(item, dict):
            return
        slug = item.get('url')
        name = item.get('name')
        if item.get('type') == 'site' and isinstance(slug, str) and re.fullmatch(r'[\w-]+', slug, re.ASCII) and isinstance(name, str):
            result[slug.lower()] = {'name': name[:160], 'provider': 'laget-se', 'url': 'https://cal.laget.se/' + slug + '.ics',
                                    'website': 'https://www.laget.se/' + slug}
        for child in item.get('children', [])[:MAX_LINKS]:
            visit(child, depth + 1)
    visit(menu.get('teamPicker'))
    return list(result.values())

def svenskalag_directory(url, page, team):
    # Official club pages expose club-relative team links; do not guess slugs.
    slug = urlsplit(url).path.strip('/').split('/')[0]
    title = re.search(r'<title>(.*?)</title>', page, re.S | re.I)
    if provider(url) != 'svenskalag' or not slug or not title or first(clean(title[1])) != first(team):
        return None
    result = {}
    for href, label in re.findall(r'<a\b[^>]*href="([^"]*)"[^>]*>(.*?)</a>', page, re.S | re.I):
        match = re.fullmatch('/(' + re.escape(slug) + r'-[a-z0-9_-]+)', href, re.I)
        name = clean(label)
        if not match or not name or len(name) > 160:
            continue
        website = 'https://www.svenskalag.se/' + match[1] + '/kalender'
        result[website] = {'name': name, 'provider': 'svenskalag', 'website': website}
    return list(result.values())

def find_provider(website, page, team):
    links = set()
    for href, label in re.findall(r'<a\b[^>]*href="(https://[^"]+)"[^>]*>(.*?)</a>', page, re.S | re.I):
        if provider(href) and ('svenskalag' in key(clean(label)) or first(team) in key(clean(label))):
            if re.fullmatch(r'/[a-z0-9_-]+/?', urlsplit(href).path, re.I) and not urlsplit(href).query:
                links.add(href)
    return next(iter(links)) if len(links) == 1 else None

def discover_club(team, roster, fetcher=fetch):
    series = re.fullmatch(r'/Teams/Info/TeamRoster/(\d+)#[^#]+', roster)
    if not series:
        return {'candidates': []}
    _, contact_page = fetcher('https://stats.swehockey.se/Teams/Info/Contacts/' + series[1])
    website = contact(contact_page, team)
    if not website:
        return {'candidates': []}
    safe_url(website, public_dns=False)
    hint = {'website': website, 'provider': provider(website)}
    try:
        final, page = fetcher(website)
        hint = {'website': final, 'provider': provider(final)}
        candidates = laget_menu(page, team, fetcher)
        if candidates is not None:
            return {'hint': {**hint, 'provider': 'laget-se'}, 'candidates': candidates}
        if not provider(final):
            linked = find_provider(final, page, team)
            if linked:
                safe_url(linked, public_dns=False)
                final, page = fetcher(linked)
                hint = {'website': final, 'provider': provider(final)}
        candidates = svenskalag_directory(final, page, team)
        return {'hint': hint, 'candidates': candidates or []}
    except Exception:
        return {'hint': hint, 'candidates': []}

def ages(value):
    result = {int(number) for number in re.findall(r'\b[UJ](\d{1,2})(?:[PFR])?\b', value, re.I)}
    result.update(int(number) for number in re.findall(r'\b[UJ]\d{1,2}[/–-](\d{1,2})\b', value, re.I))
    return result

def variant(value):
    return bool(re.search(r'\b(?:bla|rod|vit|svart|gron|gul|orange|[ab])\b', key(value)))

def sex(value):
    if re.search(r'\b[UJ]\d{1,2}F\b|\b(?:flickor|team f)\b', value, re.I):
        return 'F'
    if re.search(r'\b[UJ]\d{1,2}P\b|\bpojkar\b', value, re.I):
        return 'P'
    return None

def candidate_matches(league, team, candidates):
    group = ages(league)
    if len(group) != 1 or variant(team):
        return []
    matches = [c for c in candidates if ages(c['name']) == group]
    if any(variant(c['name']) for c in matches):
        return []
    return [c for c in matches if sex(league) != 'F' or sex(c['name']) == 'F'] if sex(league) != 'P' else [c for c in matches if sex(c['name']) != 'F']

def validate_candidate(candidate, fetcher=fetch):
    result = dict(candidate)
    if candidate['provider'] == 'svenskalag':
        _, page = fetcher(candidate['website'])
        links = set(re.findall(r'webcal://cal\.svenskalag\.se/(\d+)\b', page, re.I))
        if len(links) != 1:
            return result
        result['url'] = 'https://cal.svenskalag.se/' + next(iter(links))
    if not result.get('url'):
        return result
    _, content_type = fetcher(result['url'], 'HEAD')
    if 'calendar' in content_type.lower():
        result['verified'] = True
    return result

def groups(index):
    roster = {}
    clubs = {key(name): name for name, _, _ in index['clubs']}
    for _, team, league, _, path, *_ in index['players']:
        roster[(path, team)] = {'team': team, 'league': league, 'path': path}
    grouped = {}
    for entry in roster.values():
        name = clubs.get(key(entry['team']))
        if not name:
            stripped = re.sub(r' (?:bla|rod|vit|svart|gron|gul|orange|[a-z0-9])$', '', key(entry['team']))
            name = clubs.get(stripped)
        # Exact club identity alone; never guess a different club.
        grouped.setdefault(name or entry['team'], []).append(entry)
    return grouped

def run(index, cache, fetcher=fetch, deadline=DEADLINE):
    started = time.monotonic()
    now = time.time()
    grouped = groups(index)
    result = {}
    def job(item):
        club, entries = item
        previous = cache.get(club)
        if previous and now - previous['checked'] < (TTL if previous['data'].get('candidates') else 86400):
            data = previous['data']
        elif time.monotonic() - started >= deadline:
            return club, entries, previous, True
        else:
            representative = next((e for e in entries if key(e['team']) == key(club)), entries[0])
            try:
                data = discover_club(representative['team'], representative['path'], fetcher)
            except Exception:
                data = {'candidates': []}
            # Verify only candidates that can be uniquely identified from current rosters.
            candidates = data['candidates']
            wanted = {}
            for entry in entries:
                matching = candidate_matches(entry['league'], entry['team'], candidates)
                if len(matching) == 1:
                    candidate = matching[0]
                    wanted[candidate['website']] = candidate
            validated = {}
            for website, candidate in wanted.items():
                if time.monotonic() - started >= deadline:
                    break
                try:
                    validated[website] = validate_candidate(candidate, fetcher)
                except Exception:
                    pass
            data['candidates'] = [validated.get(c['website'], c) for c in candidates]
            previous = {'checked': now, 'data': data}
        return club, entries, previous, False
    # Prefer uncached clubs; each subsequent build advances partial coverage.
    ordered = sorted(grouped.items(), key=lambda item: cache.get(item[0], {}).get('checked', 0))
    counts = {'found': 0, 'ambiguous': 0, 'unavailable': 0, 'deferred': 0}
    with concurrent.futures.ThreadPoolExecutor(max_workers=MAX_WORKERS) as pool:
        for club, entries, previous, deferred in pool.map(job, ordered):
            if previous:
                cache[club] = previous
            data = previous['data'] if previous else {'candidates': []}
            for entry in entries:
                candidates = data['candidates']
                matching = candidate_matches(entry['league'], entry['team'], candidates)
                verified = matching[0] if len(matching) == 1 and matching[0].get('verified') else None
                status = 'found' if verified else 'ambiguous' if candidates else 'deferred' if deferred else 'unavailable'
                counts[status] += 1
                result[json.dumps([entry['path'], entry['team']], ensure_ascii=False, separators=(',', ':'))] = {
                    'status': status, 'hint': data.get('hint'), 'candidates': matching or candidates, 'verified': verified}
    return {'schemaVersion': 1, 'coverage': counts, 'teams': result}, cache

def main():
    index = json.loads(OUTPUT.read_text())
    try:
        cache = json.loads(CACHE.read_text())
    except (OSError, ValueError):
        cache = {}
    result, cache = run(index, cache)
    now = dt.datetime.now(dt.timezone.utc)
    local = now.astimezone(ZoneInfo('Europe/Stockholm'))
    result.update(generatedAt=now.isoformat(), season=local.year if local.month >= 7 else local.year - 1)
    CACHE.parent.mkdir(parents=True, exist_ok=True)
    write_json(CACHE, cache)
    write_json(DEST, result)
    print('Public provider/calendar coverage:', json.dumps(result['coverage'], ensure_ascii=False))

if __name__ == '__main__':
    main()
