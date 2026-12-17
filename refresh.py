"""Refresh the public club directory, rosters and schedules linked from Swehockey."""
import concurrent.futures
import datetime
import html
import json
from pathlib import Path
import re
import time
from urllib.request import urlopen

ORIGIN = 'https://stats.swehockey.se'
OUTPUT = Path(__file__).resolve().parent / 'dist' / 'index-data.json'

def fetch(path):
    for attempt in range(3):
        try:
            with urlopen(ORIGIN + path, timeout=20) as response:
                return response.read().decode('utf-8')
        except OSError:
            if attempt == 2:
                raise
            time.sleep(attempt + 1)

def clean(markup):
    return ' '.join(html.unescape(re.sub(r'<[^>]+>', '', markup)).split())

def district(job):
    path, name = job
    page = fetch(path)
    clubs = [(clean(title), name, url) for url, title in re.findall(
        r'<option[^>]* value="(' + re.escape(path) + r'/[^"/]+/ScheduleAndResults/Overview/\d+)">([^<]+)</option>',
        page)]
    logos = []
    for figure in re.findall(r'<figure\b[^>]*>(.*?)</figure>', page, re.S):
        image = re.search(r'<img\b[^>]*\bsrc="(https://blob\.api\.swehockey\.net/blob/[^"/]+)"', figure)
        title = re.search(r'<figcaption\b[^>]*>(.*?)</figcaption>', figure, re.S)
        if image and title:
            logos.append((clean(title[1]), name, image[1]))
    return clubs, logos


def read_districts(home):
    districts = sorted(set((path, clean(name)) for path, name in re.findall(
        r'href="(/District/[^"/]+)">([^<]+)</a>', home)))
    with concurrent.futures.ThreadPoolExecutor(max_workers=5) as pool:
        results = list(pool.map(district, districts))
    clubs = sorted({row for entries, _ in results for row in entries})
    logos = sorted({row for _, entries in results for row in entries})
    return clubs, logos


def club_series(club):
    path = club[2].split('/ScheduleAndResults/', 1)[0]
    page = fetch(club[2])
    return set(re.findall(
        re.escape(path) + r'/ScheduleAndResults/(?:Overview|Live)/(\d+)', page))


def roster(series):
    path = '/Teams/Info/TeamRoster/' + series
    page = fetch(path)
    league = clean(re.search(r'<h1>(.*?)</h1>', page, re.S)[1])
    records = []
    teams = re.split(r'<a id="([^"]+)">\s*</a><table class="tblBorderNoPad table table-borderless">', page)
    for anchor, section in zip(teams[1::2], teams[2::2]):
        table = section.split('</table>', 1)[0]
        title = re.search(r'<th[^>]*class="tdTitle[^"]*">(.*?)</th>', table, re.S)
        if not title:
            continue
        club = clean(title[1])
        for name, birthdate, position in re.findall(
            r'<strong>([^<>]+)</strong></td><td[^>]*>([^<]*)</td><td[^>]*>([^<]*)</td>',
            table):
            name = clean(name)
            if ', ' in name:
                surname, given = name.split(', ', 1)
                name = f'{given} {surname}'
            identity = clean(birthdate)
            if not re.fullmatch(r'\d{4}-\d{2}-\d{2}', identity):
                identity = club
            records.append((name, club, league, clean(position), path + '#' + anchor, identity))
    related = set(re.findall(r'href="/ScheduleAndResults/(?:Overview|Live)/(\d+)"', page))
    return records, related


def read_rosters(series, pool):
    checked = set()
    players = set()
    pending = set(series)
    while pending:
        checked.update(pending)
        related_series = set()
        for records, related in pool.map(roster, sorted(pending)):
            players.update(records)
            related_series.update(related)
        pending = related_series - checked
    return sorted(players), checked

def schedule(series):
    page = fetch('/ScheduleAndResults/Schedule/' + series)
    body = page.partition('id="groupStandingResultContent"')[2].partition('</section>')[0]
    games = []
    day = ''
    for row in re.findall(r'<tr\b[^>]*>(.*?)</tr>', body, re.S):
        cells = re.findall(r'<td\b[^>]*?(?:/>|>(.*?)</td>)', row, re.S)
        time_index = next((i for i, cell in enumerate(cells) if 'class="dateLink"' in cell), None)
        if time_index is None or len(cells) < time_index + 4:
            continue
        clock, teams, score = map(clean, cells[time_index:time_index + 3])
        date_match = re.search(r'\d{4}-\d{2}-\d{2}', ' '.join(map(clean, cells[:time_index + 1])))
        if date_match:
            day = date_match[0]
        time_match = re.search(r'\d{2}:\d{2}', clock)
        if not day or ' - ' not in teams:
            continue
        date = f'{day} {time_match[0]}' if time_match else day
        game_link = re.search(r'/Game/Events/\d+', cells[time_index + 2])
        games.append((date, teams, score, clean(cells[-1]), game_link[0] if game_link else ''))
    return series, sorted(games)


def write_json(path, data):
    temporary = path.with_suffix('.tmp')
    temporary.write_text(json.dumps(data, ensure_ascii=False, separators=(',', ':')), encoding='utf-8')
    temporary.replace(path)


def standings(series):
    page = fetch('/ScheduleAndResults/Standings/' + series)
    tables = []
    for table in re.findall(r'<table class="tblContent"[^>]*>(.*?)</table>', page, re.S):
        title = re.search(r'<h2[^>]*>(.*?)</h2>', table, re.S)
        if not title or not clean(title[1]).startswith('Standings'):
            continue
        headers = []
        rows = []
        for row in re.findall(r'<tr\b[^>]*>(.*?)</tr>', table, re.S):
            cells = [(tag, clean(value)) for tag, attributes, value in re.findall(
                r'<(th|td)\b([^>]*?)>(.*?)</\1>', row, re.S) if 'd-sm-none' not in attributes]
            values = [value for _, value in cells]
            if len(values) < 3:
                continue
            if values[0] == 'RK' and 'Team' in values:
                headers = values
            elif headers and cells[0][0] == 'td' and len(values) == len(headers):
                rows.append(values)
        if headers and rows:
            tables.append({'title': clean(title[1]), 'headers': headers, 'rows': rows})
    return series, tables


def refresh_standings(players):
    series = sorted({row[4].split('#', 1)[0].rsplit('/', 1)[-1] for row in players})
    with concurrent.futures.ThreadPoolExecutor(max_workers=5) as pool:
        tables = dict(pool.map(standings, series))
    if not any(tables.values()):
        raise RuntimeError('No standings could be parsed')
    directory = OUTPUT.parent / 'standings'
    directory.mkdir(exist_ok=True)
    for series_id, groups in tables.items():
        write_json(directory / f'{series_id}.json', groups)
    for old in directory.glob('*.json'):
        if old.stem not in tables:
            old.unlink()
    print(f'{sum(map(len, tables.values()))} standings tables')


def player_stats(series):
    page = fetch('/Teams/Info/PlayersByTeam/' + series)
    teams = re.split(r'<a id="([^"]+)">\s*</a><table class="tblBorderNoPad"', page)
    result = {}
    fields = {
        'GP', 'G', 'A', 'TP', 'PIM', 'GWG', 'PPG', 'SHG',
        'GPI', 'MIP', 'GA', 'SVS', 'SOG', 'SVS%', 'GAA', 'SO'
    }
    for team, section in zip(teams[1::2], teams[2::2]):
        records = {}
        for table in re.findall(r'<table class="tblContent"[^>]*>(.*?)</table>', section, re.S):
            headers = []
            for row in re.findall(r'<tr\b[^>]*>(.*?)</tr>', table, re.S):
                labels = [clean(c) for c in re.findall(r'<th\b[^>]*>(.*?)</th>', row, re.S)]
                if 'Name' in labels:
                    headers = labels
                    continue
                cells = [clean(c) for c in re.findall(r'<td\b[^>]*>(.*?)</td>', row, re.S)]
                if not headers or len(cells) != len(headers):
                    continue
                values = dict(zip(headers, cells))
                name = values.get('Name', '')
                if ', ' not in name:
                    continue
                surname, given = name.split(', ', 1)
                name = f'{given} {surname}'
                record = records.setdefault(name, {})
                record.update({key: value for key, value in values.items() if key in fields and value})
        if records:
            result[clean(team)] = records
    return series, result


def refresh_player_stats(players):
    series = sorted({row[4].split('#', 1)[0].rsplit('/', 1)[-1] for row in players})
    with concurrent.futures.ThreadPoolExecutor(max_workers=5) as pool:
        stats = dict(pool.map(player_stats, series))
    if not any(stats.values()):
        raise RuntimeError('No player statistics could be parsed')
    directory = OUTPUT.parent / 'player-stats'
    directory.mkdir(exist_ok=True)
    for series_id, teams in stats.items():
        write_json(directory / f'{series_id}.json', teams)
    for old in directory.glob('*.json'):
        if old.stem not in stats:
            old.unlink()
    print(f'Player statistics in {sum(bool(teams) for teams in stats.values())} series')


def refresh_schedules(players):
    series_with_players = sorted({row[4].split('#', 1)[0].rsplit('/', 1)[-1] for row in players})
    with concurrent.futures.ThreadPoolExecutor(max_workers=5) as pool:
        schedules = dict(pool.map(schedule, series_with_players))
    if not any(schedules.values()):
        raise RuntimeError('No match schedules could be parsed')
    schedule_dir = OUTPUT.parent / 'matches'
    schedule_dir.mkdir(exist_ok=True)
    for series_id, games in schedules.items():
        write_json(schedule_dir / f'{series_id}.json', games)
    for old in schedule_dir.glob('*.json'):
        if old.stem not in schedules:
            old.unlink()
    print(f'{sum(map(len, schedules.values()))} games in {len(schedules)} schedules')


def main(*, index_only=False):
    home = fetch('/')
    clubs, logos = read_districts(home)
    series = set(re.findall(r'href="/ScheduleAndResults/(?:Overview|Live)/(\d+)"', home))
    with concurrent.futures.ThreadPoolExecutor(max_workers=5) as pool:
        for club_competitions in pool.map(club_series, clubs):
            series.update(club_competitions)
        players, series = read_rosters(series, pool)
    if len(clubs) < 100 or len(players) < 1000:
        raise RuntimeError('Unexpected source structure or incomplete index')
    identities = {}
    public_players = []
    for name, club, league, position, path, identity in players:
        player_id = identities.setdefault((name.casefold(), identity), len(identities) + 1)
        public_players.append((name, club, league, position, path, player_id))

    if not index_only:
        write_json(OUTPUT.parent / 'club-logos.json', logos)
        refresh_schedules(public_players)
        refresh_standings(public_players)
        refresh_player_stats(public_players)
    write_json(OUTPUT, {'updated': datetime.date.today().isoformat(), 'clubs': clubs, 'players': public_players})
    print(f'{len(clubs)} clubs, {len(players)} roster entries, {len(series)} series pages checked')

if __name__ == '__main__':
    main()
