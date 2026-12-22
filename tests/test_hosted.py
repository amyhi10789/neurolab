"""Exercise the hosted routes without writing to Firebase or sending email."""
import json
import os
import unittest
from unittest.mock import patch

from fastapi.testclient import TestClient
import server


class HostedTests(unittest.TestCase):
    def test_local_training_assets(self):
        for asset in ('browser-trainer.js', 'training-worker.js', 'vendor/tf.min.js',
                      'vendor/tfjs-backend-wasm.wasm', 'browser-data/iris.json',
                      'browser-data/mnist.bin', 'browser-data/catsdogs.bin'):
            with self.subTest(asset=asset):
                self.assertEqual(self.client.get('/' + asset).status_code, 200)

    def setUp(self):
        self.client = TestClient(server.app, headers={'Origin': server.PAGES_ORIGIN})
        self.enterContext(patch.dict(os.environ, RENDER='true', NEUROLAB_PUBLIC_URL=''))

    @patch.dict(os.environ, {'NEUROLAB_MAIL_FROM': 'sender@example.org', 'BREVO_API_KEY': 'fake'}, clear=True)
    @patch('server.requests.post')
    def test_hosted_email(self, post):
        self.assertTrue(server.mail_configured())
        post.return_value.status_code = 201
        server.send_mail('parent@example.org', 'Approve', 'Link')
        post.assert_called_once_with('https://api.brevo.com/v3/smtp/email',
            headers={'api-key': 'fake'}, timeout=12, allow_redirects=False,
            json={'sender': {'name': 'NeuroLab', 'email': 'sender@example.org'},
                  'to': [{'email': 'parent@example.org'}], 'subject': 'Approve', 'textContent': 'Link'})
        button = '<a href="https://example.org/?account=reset#sample">Reset password</a>'
        server.send_mail('parent@example.org', 'Reset', 'Link', html_body=button)
        self.assertEqual(post.call_args.kwargs['json']['htmlContent'], button)
        self.assertEqual(post.call_args.kwargs['json']['textContent'], 'Link')
        post.return_value.status_code = 401
        with self.assertRaises(server.HTTPException) as failure:
            server.send_mail('parent@example.org', 'Approve', 'Link')
        self.assertEqual(failure.exception.status_code, 503)
        del os.environ['BREVO_API_KEY']
        self.assertFalse(server.mail_configured())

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

    def test_workspace_prepares_optimizer_once_without_starting_a_run(self):
        import trainer
        with patch.object(server, '_prepared', False), patch.dict(trainer.OPTIMIZERS, Adam=unittest.mock.Mock()):
            before = list(server.RUNS)
            for _ in range(2):
                response = self.client.post('/prepare')
                self.assertEqual(response.json(), {'ready': True})
                self.assertEqual(response.headers['access-control-allow-origin'], server.PAGES_ORIGIN)
            trainer.OPTIMIZERS['Adam'].assert_called_once()
            self.assertEqual(before, list(server.RUNS))
