"""Exercise the hosted routes without writing to Firebase or sending email."""
import json
import os
import unittest
from unittest.mock import patch

from fastapi.testclient import TestClient
import server


class HostedTests(unittest.TestCase):
    def setUp(self):
        self.client = TestClient(server.app, headers={'Origin': server.PAGES_ORIGIN})
        self.enterContext(patch.dict(os.environ, RENDER='true', NEUROLAB_PUBLIC_URL=''))

    def test_pages_preflight(self):
        headers = {'Access-Control-Request-Method': 'POST',
                   'Access-Control-Request-Headers': 'content-type'}
        for path in ('/signup/login', '/signup/profile', '/train', '/predict', '/stop'):
            response = self.client.options(path, headers=headers)
            self.assertEqual(response.headers['access-control-allow-origin'], server.PAGES_ORIGIN)
        response = self.client.options('/train', headers={**headers, 'Origin': 'https://other.example'})
        self.assertNotIn('access-control-allow-origin', response.headers)

    def test_link_destinations(self):
        for origin, expected in [(server.PAGES_ORIGIN, server.PAGES_ORIGIN + '/neurolab'),
                                 (server.RENDER_ORIGIN, server.RENDER_ORIGIN),
                                 ('https://other.example', server.RENDER_ORIGIN)]:
            request = server.Request({'type': 'http', 'headers': [(b'origin', origin.encode())]})
            self.assertEqual(server.site_origin(request), expected)

    def test_train_and_predict(self):
        spec = dict(task='classification', dataset='iris', training={'epochs': 1},
                    model=[dict(type='Linear', params=dict(in_features=4, out_features=3))])
        self.assertTrue(self.client.post('/validate', json=spec).json()['ok'])
        done = json.loads(self.client.post('/train', json=spec).text.splitlines()[-1])
        self.assertEqual(done['type'], 'done', done)
        self.addCleanup(server.RUNS.pop, done['run_id'])
        response = self.client.post('/predict', json={'run_id': done['run_id'], 'values': done['examples'][0]})
        self.assertEqual(len(response.json()['probabilities']), 3)
