"""Reuse one Node client per import thread across consecutive downloads."""
import json
from pathlib import Path
import subprocess
import threading
import time
import weakref

WORKER = Path(__file__).resolve().parent / 'scripts' / 'swehockey-import.mjs'
_local = threading.local()


def close_worker(process):
    try:
        process.stdin.close()
    except BrokenPipeError:
        pass
    try:
        process.wait(timeout=3)
    except subprocess.TimeoutExpired:
        process.kill()
        process.wait()
    process.stdout.close()


class Worker:
    def __init__(self):
        self.process = subprocess.Popen(
            ['node', '--use-system-ca', str(WORKER)], stdin=subprocess.PIPE, stdout=subprocess.PIPE,
            encoding='utf-8',
        )

        weakref.finalize(self, close_worker, self.process)

    def read(self, path, timeout):
        self.process.stdin.write(json.dumps({'path': path, 'timeout': timeout}) + '\n')
        self.process.stdin.flush()
        line = self.process.stdout.readline()
        if not line:
            raise OSError('Swehockey client stopped')
        return json.loads(line)


def fetch(path, *, history=False):
    for attempt in range(3):
        try:
            if not hasattr(_local, 'worker') or _local.worker.process.poll() is not None:
                _local.worker = Worker()
            result = _local.worker.read(path, 15000 if history else 20000)
            if 'text' in result:
                return result['text']
            if history and result.get('status') == 404:
                return ''
            raise OSError(result.get('error') or f"HTTP {result['status']}")
        except OSError:
            if attempt == 2:
                raise
            time.sleep(attempt + 1)
