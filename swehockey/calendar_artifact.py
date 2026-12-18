"""Reuse a fresh calendar-address inventory from a trusted successful main build."""
import datetime as dt
import json
import os
import subprocess
from pathlib import Path
from tempfile import TemporaryDirectory
from zoneinfo import ZoneInfo
from swehockey.calendar_index import DEST

ARTIFACT = 'public-calendar-address-index'
WORKFLOW = 'github-pages.yml'
MAX_BYTES = 30 * 1024 * 1024
MAX_AGE = dt.timedelta(days=7)
SCHEMA = 1

def season(now):
    local = now.astimezone(ZoneInfo('Europe/Stockholm'))
    return local.year if local.month >= 7 else local.year - 1

def fresh_inventory(data, now=None):
    now = now or dt.datetime.now(dt.timezone.utc)
    if not isinstance(data, dict) or data.get('schemaVersion') != SCHEMA or data.get('season') != season(now):
        return False
    try:
        generated = dt.datetime.fromisoformat(data['generatedAt'])
        if generated.tzinfo is None or not dt.timedelta(0) <= now - generated <= MAX_AGE:
            return False
        coverage = data['coverage']
        teams = data['teams']
        statuses = {'found', 'ambiguous', 'unavailable', 'deferred'}
        if not isinstance(teams, dict) or not teams or not isinstance(coverage, dict) or set(coverage) != statuses:
            return False
        actual = dict.fromkeys(statuses, 0)
        for key, entry in teams.items():
            if not isinstance(key, str) or not isinstance(entry, dict) or entry.get('status') not in statuses:
                return False
            if not isinstance(entry.get('candidates'), list):
                return False
            if any(not isinstance(candidate, dict) for candidate in entry['candidates']):
                return False
            if entry['status'] == 'found':
                verified = entry.get('verified')
                if not isinstance(verified, dict) or verified.get('verified') is not True or not isinstance(verified.get('url'), str):
                    return False
            actual[entry['status']] += 1
        return coverage == actual
    except (KeyError, TypeError, ValueError):
        return False

def read_fresh(path, now=None):
    try:
        if path.stat().st_size > MAX_BYTES:
            return None
        raw = path.read_bytes()
        data = json.loads(raw)
        return raw if fresh_inventory(data, now) else None
    except (OSError, ValueError):
        return None

def gh_json(args):
    result = subprocess.run(['gh', 'api', *args], check=True, capture_output=True, timeout=30)
    return json.loads(result.stdout)

def trusted_runs(payload, repo, current):
    for run in payload.get('workflow_runs', []):
        if (run.get('id') != current and run.get('status') == 'completed' and run.get('conclusion') == 'success'
            and run.get('event') in ('push', 'workflow_dispatch') and run.get('head_branch') == 'main'
            and (run.get('head_repository') or {}).get('full_name', '').lower() == repo.lower()
            and (run.get('repository') or {}).get('full_name', '').lower() == repo.lower()):
            yield run['id']

def restore_artifact(repo, current, dest, artifact, filename, read, max_bytes,
                     api=gh_json, download=None, now=None):
    # Only successful runs of this repository's Pages workflow are trusted.
    endpoint = f'repos/{repo}/actions/workflows/{WORKFLOW}/runs?branch=main&status=success&per_page=20'
    for run_id in trusted_runs(api([endpoint]), repo, current):
        artifacts = api([f'repos/{repo}/actions/runs/{run_id}/artifacts?name={artifact}']).get('artifacts', [])
        candidates = [a for a in artifacts if a.get('name') == artifact and not a.get('expired')
                      and 0 < (a.get('size_in_bytes') or 0) <= max_bytes]
        if len(candidates) != 1:
            continue
        try:
            with TemporaryDirectory() as directory:
                if download:
                    download(run_id, Path(directory))
                else:
                    subprocess.run(['gh', 'run', 'download', str(run_id), '--repo', repo,
                                    '--name', artifact, '--dir', directory], check=True,
                                   capture_output=True, timeout=180)
                path = Path(directory) / filename
                if path.is_symlink() or sorted(p.name for p in Path(directory).iterdir()) != [path.name]:
                    continue
                raw = read(path, now)
                if raw is None:
                    # An older successful artifact might still be valid if this one
                    # is corrupted; no timestamp is changed when it is reused.
                    continue
                dest.parent.mkdir(parents=True, exist_ok=True)
                temporary = dest.with_suffix('.tmp')
                temporary.write_bytes(raw)
                temporary.replace(dest)
                return run_id
        except (OSError, subprocess.SubprocessError):
            continue
    return None

def restore(repo, current, dest=DEST, api=gh_json, download=None, now=None):
    return restore_artifact(repo, current, dest, ARTIFACT, 'calendar-discovery.json',
                            read_fresh, MAX_BYTES, api, download, now)

def main():
    output = os.environ.get('GITHUB_OUTPUT')
    run = None
    try:
        run = restore(os.environ['GITHUB_REPOSITORY'], int(os.environ['GITHUB_RUN_ID']))
    except (OSError, ValueError, KeyError, subprocess.SubprocessError):
        print('Previous calendar inventory unavailable; generating a new one.')
    print(f'Reused public calendar address inventory from trusted main run {run}.' if run
          else 'No compatible fresh calendar inventory; generating a new one.')
    if output:
        with open(output, 'a', encoding='utf-8') as file:
            file.write('reused=' + ('true' if run else 'false') + '\n')

if __name__ == '__main__':
    main()
