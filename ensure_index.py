"""Prepare the local search index without touching schedules or tracked assets."""
import refresh


def ensure_index():
    if refresh.OUTPUT.is_file():
        return
    print('Hämtar sökregistret från Swehockey. Första starten kan ta flera minuter.', flush=True)
    refresh.main(index_only=True)


if __name__ == '__main__':
    ensure_index()
