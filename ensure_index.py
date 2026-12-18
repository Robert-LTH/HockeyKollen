"""Prepare the local search index without touching schedules or tracked assets."""
import os
from pathlib import Path
import sys

import refresh


def ensure_index():
    if refresh.OUTPUT.is_file():
        return
    if sys.platform == 'darwin' and Path('/etc/ssl/cert.pem').is_file():
        os.environ.setdefault('SSL_CERT_FILE', '/etc/ssl/cert.pem')
    print('Hämtar sökregistret från Swehockey. Första starten kan ta flera minuter.', flush=True)
    refresh.main(index_only=True)


if __name__ == '__main__':
    ensure_index()
