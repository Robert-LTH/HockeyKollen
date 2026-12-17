"""Shared settings and file helpers for Swehockey imports."""
import html
import json
from pathlib import Path
import re

ORIGIN = 'https://stats.swehockey.se'
OUTPUT = Path(__file__).resolve().parent.parent / 'dist' / 'index-data.json'


def clean(markup):
    return ' '.join(html.unescape(re.sub(r'<[^>]+>', '', markup)).split())


def write_json(path, data):
    temporary = path.with_suffix('.tmp')
    temporary.write_text(json.dumps(data, ensure_ascii=False, separators=(',', ':')), encoding='utf-8')
    temporary.replace(path)
