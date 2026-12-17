"""Index Swehockey's public rosters by season without publishing birth dates."""
import argparse
from collections import defaultdict
from concurrent.futures import ThreadPoolExecutor
from datetime import date, timedelta
import gzip
from hashlib import sha256
import json
import re
import time
from urllib.error import HTTPError
from urllib.request import Request, urlopen
from uuid import uuid4

from swehockey.common import ORIGIN, OUTPUT, clean, write_json

GROUP_HEADING = re.compile(
    r'<td\b[^>]*\bcolspan="5"[^>]*>\s*<a href="/ScheduleAndResults/(?:Overview|Schedule|Live)/(\d+)">',
)
TEAM_TABLE = re.compile(r'<a id="([^"]+)">\s*</a><table class="tblBorderNoPad table table-borderless">')
PLAYER_ROW = re.compile(r'<strong>([^<>]+)</strong></td><td[^>]*>([^<]*)</td><td[^>]*>([^<]*)</td>')
BIRTH_DATE = re.compile(r'\d{4}-\d{2}-\d{2}')
HISTORY = OUTPUT.parent / 'player-history'


def fetch(path):
    request = Request(ORIGIN + path, headers={'Accept-Encoding': 'gzip'})
    for attempt in range(3):
        try:
            with urlopen(request, timeout=15) as response:
                body = response.read()
                if response.headers.get('Content-Encoding') == 'gzip':
                    body = gzip.decompress(body)
                return body.decode('utf-8')
        except HTTPError as error:
            if error.code == 404:
                return ''
            if attempt == 2:
                raise
        except (OSError, UnicodeError):
            if attempt == 2:
                raise
        time.sleep(attempt + 1)


def groups_on(day):
    markup = fetch(f'/GamesByDate/{day}/ByGroup/null')
    if not re.search(r'id="tbDate"[^>]*value="' + str(day) + '"', markup):
        raise ValueError(f'Archive response did not contain {day}')
    content = markup.partition('class="tblContent"')[2].partition('</table>')[0]
    return set(GROUP_HEADING.findall(content))


def read_roster(group):
    path = f'/Teams/Info/TeamRoster/{group}'
    page = fetch(path)
    title = re.search(r'<h1>(.*?)</h1>', page, re.S)
    if not title:
        return []
    league = clean(title[1])
    records = []
    sections = TEAM_TABLE.split(page)
    for anchor, section in zip(sections[1::2], sections[2::2]):
        table = section.split('</table>', 1)[0]
        team = re.search(r'<th[^>]*class="tdTitle[^"]*">(.*?)</th>', table, re.S)
        if not team:
            continue
        club = clean(team[1])
        for name, birthday, position in PLAYER_ROW.findall(table):
            name = clean(name)
            if ', ' in name:
                surname, given = name.split(', ', 1)
                name = f'{given} {surname}'
            birthday = clean(birthday)
            records.append((name, club, league, clean(position), path + '#' + anchor,
                            birthday if BIRTH_DATE.fullmatch(birthday) else ''))
    return records


def run_jobs(pool, function, items):
    def attempt(item):
        try:
            return function(item), False
        except (OSError, ValueError) as error:
            print(f'{item}: {error}', flush=True)
            return [], True
    return list(pool.map(attempt, items))


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument('seasons', type=int, nargs='+', help='First year of each season')
    args = parser.parse_args()
    current_bytes = OUTPUT.read_bytes()
    current = json.loads(current_bytes)
    current_digest = sha256(current_bytes).hexdigest()
    batch = uuid4().hex[:12]
    current_groups = sorted({entry[4].split('#')[0].rsplit('/', 1)[-1] for entry in current['players']})
    current_ids = defaultdict(set)
    for name, _, _, _, path, identity in current['players']:
        current_ids[name.casefold(), path].add(identity)

    HISTORY.mkdir(exist_ok=True)
    with ThreadPoolExecutor(max_workers=10) as pool:
        current_rosters = run_jobs(pool, read_roster, current_groups)
        current_identity = defaultdict(set)
        for records, _ in current_rosters:
            for name, _, _, _, path, birthday in records:
                if birthday:
                    current_identity[name.casefold(), birthday].update(current_ids[name.casefold(), path])
        archived_ids = {}
        for year in sorted(set(args.seasons), reverse=True):
            start = date(year, 7, 1)
            end = date(year + 1, 7, 1)
            days = [start + timedelta(days=offset) for offset in range((end - start).days)]
            group_results = run_jobs(pool, groups_on, days)
            groups = sorted({group for matches, _ in group_results for group in matches})
            print(f'{year}: {len(groups)} scheduled groups across {len(days)} dates', flush=True)
            if not groups:
                continue

            roster_results = run_jobs(pool, read_roster, groups)
            players = set()
            for records, _ in roster_results:
                for name, club, league, position, path, birthday in records:
                    key = (name.casefold(), birthday)
                    known = current_identity.get(key, set()) if birthday else set()
                    identity = next(iter(known)) if len(known) == 1 else archived_ids.setdefault(
                        key if birthday else (name.casefold(), '', club.casefold()), f'h{batch}-{len(archived_ids) + 1}')
                    players.add((name, club, league, position, path, identity))
            if not players:
                continue
            missing_days = sum(failed for _, failed in group_results)
            missing_groups = sum(not records for records, _ in roster_results)
            roster_keys = sorted({(club, league, path) for _, club, league, _, path, _ in players})
            roster_indices = {key: index for index, key in enumerate(roster_keys)}
            affiliations = defaultdict(set)
            for name, club, league, _, path, identity in players:
                affiliations[name, identity].add(roster_indices[club, league, path])
            write_json(HISTORY / f'{year}.json', {
                'currentDigest': current_digest,
                'missingDays': missing_days,
                'missingRosters': missing_groups,
                'rosters': roster_keys,
                'players': [(name, identity, sorted(groups)) for (name, identity), groups in sorted(
                    affiliations.items(), key=lambda item: (item[0][0], str(item[0][1])))]
            })
            print(f'{year}: {len(players)} entries, {missing_days} unavailable dates, '
                  f'{missing_groups} groups without roster entries', flush=True)
    available = sorted(int(path.stem) for path in HISTORY.glob('*.json') if path.stem.isdigit())
    if available:
        write_json(HISTORY / 'seasons.json', available)


if __name__ == '__main__':
    main()
