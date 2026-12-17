import unittest
from unittest.mock import patch

import swehockey_client as client


class ImportTests(unittest.TestCase):
    @patch.object(client, '_local')
    def test_missing_archive_is_empty(self, local):
        local.worker.process.poll.return_value = None
        local.worker.read.return_value = {'status': 404}
        self.assertEqual(client.fetch('/', history=True), '')
        local.worker.read.assert_called_once_with('/', 15000)

    @patch.object(client.time, 'sleep')
    @patch.object(client, '_local')
    def test_retries_transient_errors(self, local, sleep):
        local.worker.process.poll.return_value = None
        local.worker.read.side_effect = [{'status': 503}, {'error': 'timeout'}, {'text': 'Åmål'}]
        self.assertEqual(client.fetch('/'), 'Åmål')
        local.worker.read.assert_called_with('/', 20000)
        self.assertEqual(sleep.call_count, 2)
