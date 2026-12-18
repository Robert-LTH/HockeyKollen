"""Reuse the public search index from a trusted Pages build for at most 24 hours."""
import datetime as dt
import json
import os
import subprocess
import sys
from pathlib import Path
from swehockey.common import OUTPUT
from swehockey.calendar_artifact import gh_json, restore_artifact, season

ARTIFACT = 'public-search-index'
MAX_BYTES = 160 * 1024 * 1024
MAX_AGE = dt.timedelta(hours=24)
SCHEMA = 1

def valid_index(data):
    if not isinstance(data, dict):
        return False
    clubs, players = data.get('clubs'), data.get('players')
    if not isinstance(clubs, list) or len(clubs) < 100 or not isinstance(players, list) or len(players) < 1000:
        return False
    return (all(isinstance(row, list) and len(row) == 3 and all(isinstance(value, str) for value in row) for row in clubs)
            and all(isinstance(row, list) and len(row) == 6 and all(isinstance(value, str) for value in row[:5])
                    and type(row[5]) is int and row[5] > 0 for row in players))

def fresh_index(data, now=None):
    now = now or dt.datetime.now(dt.timezone.utc)
    if not valid_index(data) or data.get('schemaVersion') != SCHEMA or data.get('season') != season(now):
        return False
    try:
        generated = dt.datetime.fromisoformat(data['generatedAt'])
        return generated.tzinfo is not None and dt.timedelta(0) <= now - generated <= MAX_AGE
    except (KeyError, TypeError, ValueError):
        return False

def read_fresh(path, now=None):
    try:
        if path.stat().st_size > MAX_BYTES:
            return None
        raw = path.read_bytes()
        return raw if fresh_index(json.loads(raw), now) else None
    except (OSError, ValueError):
        return None

def stamp(path=OUTPUT, now=None):
    # Only called after a new successful import, never after restoration.
    now = now or dt.datetime.now(dt.timezone.utc)
    if path.stat().st_size > MAX_BYTES:
        raise ValueError('Search index exceeds artifact size limit')
    data = json.loads(path.read_bytes())
    if not valid_index(data):
        raise ValueError('Search index is incomplete or invalid')
    data.update(schemaVersion=SCHEMA, season=season(now), generatedAt=now.isoformat())
    temp = path.with_suffix('.tmp')
    temp.write_text(json.dumps(data, ensure_ascii=False, separators=(',', ':')), encoding='utf-8')
    temp.replace(path)

def restore(repo, current, dest=OUTPUT, api=gh_json, download=None, now=None):
    return restore_artifact(repo, current, dest, ARTIFACT, 'index-data.json',
                            read_fresh, MAX_BYTES, api, download, now)

def main():
    if sys.argv[1:] == ['stamp']:
        stamp()
        print('Recorded generation time for the newly built search index.')
        return
    run = None
    try:
        run = restore(os.environ['GITHUB_REPOSITORY'], int(os.environ['GITHUB_RUN_ID']))
    except (OSError, ValueError, KeyError, subprocess.SubprocessError):
        print('Previous search index unavailable; generating a new one.')
    print(f'Reused public search index from trusted main run {run}.' if run
          else 'No compatible fresh search index; generating a new one.')
    if output := os.environ.get('GITHUB_OUTPUT'):
        with open(output, 'a', encoding='utf-8') as file:
            file.write('reused=' + ('true' if run else 'false') + '\n')

if __name__ == '__main__':
    main()
