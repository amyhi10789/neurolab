"""Run with python -m unittest tests.test_signup. Never sends email."""
import json
import os
import uuid
import re
import unittest
from datetime import date
from unittest.mock import patch
from fastapi.testclient import TestClient
import server


class SignupTests(unittest.TestCase):
    def setUp(self):
        server.attempts.clear()
        server.deliveries.clear()
        self.owner = self.enterContext(patch('server.registry.username_owner', return_value=None))
        server.confirmations.clear()
        server.permissions.clear()
        self.available = self.enterContext(patch('server.registry.available'))
        self.reserve = self.enterContext(patch('server.registry.reserve'))
        self.register = self.enterContext(patch('server.registry.register'))
        self.credentials = dict(username='MoonCat', password='local sample password')
        self.client = TestClient(server.app)
        self.lookup = self.enterContext(patch('server.auth.get_user_by_email'))
        self.lookup.side_effect = server.auth.UserNotFoundError('No match')
        values = {k: 'sender@example.org' for k in server.MAIL_KEYS}
        values['NEUROLAB_REVIEW_INBOX'] = 'private@example.org'
        self.enterContext(patch.dict(os.environ, values))
        self.smtp = self.enterContext(patch('server.smtplib.SMTP_SSL'))
        self.send = self.smtp.return_value.__enter__.return_value.send_message
        self.email = 'student@example.org'

    def post(self, path, **kwargs):
        if path in ('send-link', 'parent-request'):
            years = kwargs.pop('age', 10 if path == 'parent-request' else 21)
            kwargs = {**self.credentials, **self.details(years), **kwargs}
        return self.client.post('/signup/'+path, json=kwargs)

    def details(self, years):
        return dict(firstName='Test', lastName='Learner', birthday=f'{date.today().year-years}-01-01')

    def test_registered_email_stops_before_delivery(self):
        self.lookup.side_effect = None
        result = self.post('send-link', email='  ' + self.email + '  ')
        self.lookup.assert_called_once_with(self.email, app=server.lookup_app)
        self.assertEqual(result.status_code, 409)
        self.assertIn('already registered', result.json()['detail'])
        self.send.assert_not_called()
        self.assertFalse(server.confirmations)

    def test_existing_and_pending_names_fail_on_first_page(self):
        self.owner.return_value = 'owner'
        self.assertEqual(self.post('username', username='moONCAT').status_code, 409)
        self.assertEqual(self.post('parent-request', email='guardian@example.org').status_code, 409)
        self.send.assert_not_called()
        self.owner.return_value = None
        self.assertTrue(self.post('username', username='MoonCat').json()['available'])
        self.link()
        self.assertEqual(self.post('username', username='moONCAT').status_code, 409)
        self.assertEqual(self.post('parent-request', email='guardian@example.org').status_code, 409)

    def test_duplicate_checks_are_rate_limited(self):
        for _ in range(10):
            self.assertEqual(self.post('username', username='MoonCat').status_code, 200)
        self.assertEqual(self.post('username', username='MoonCat').status_code, 429)
        self.assertEqual(self.owner.call_count, 10)

    def test_lookup_failure_does_not_send(self):
        self.lookup.side_effect = server.GoogleAuthError('private error')
        result = self.post('send-link', email=self.email)
        self.assertEqual(result.status_code,503)
        self.assertNotIn('private error',result.text)
        self.send.assert_not_called()

    def test_login_only_discloses_firebase_identifier_after_password_check(self):
        with patch('server.auth.get_user') as get, patch('signup_registry.requests.post') as request:
            payload = self.credentials
            self.assertEqual(self.post('login', **payload).status_code, 401)
            request.assert_not_called()
            self.owner.return_value = 'owner'
            get.return_value.email = self.email
            get.return_value.disabled = False
            response = request.return_value
            response.status_code = 400
            response.json.return_value = {'error': {'message': 'INVALID_PASSWORD'}}
            rejected = self.post('login', **payload)
            self.assertEqual(rejected.status_code, 401)
            self.assertNotIn(self.email, rejected.text)
            response.status_code = 200
            response.json.return_value = {'idToken': 'sample', 'localId': 'different'}
            self.assertEqual(self.post('login', **payload).status_code, 401)
            response.json.return_value['localId'] = 'owner'
            self.assertEqual(self.post('login', **payload).json(), {'email': self.email})

    def link(self, age=13):
        response = self.post('send-link', email=self.email, age=age)
        self.assertEqual(response.json(), {'sent': True})
        message = self.send.call_args.args[0]
        self.assertEqual(message['To'], self.email)
        match = re.search(r'http://localhost:\d+/\?confirm=1#([\w-]{43})', message.get_content())
        self.assertIsNotNone(match)
        self.assertNotIn(self.credentials['password'], str(server.confirmations))
        self.assertNotIn(self.credentials['password'], message.get_content())
        return dict(token=match[1], password=self.credentials['password'])

    def test_link_requires_original_password_and_only_works_once(self):
        self.assertEqual(self.post('send-link', email=self.email, age=12).status_code, 400)
        self.send.assert_not_called()
        data = self.link()
        self.assertEqual(self.client.get('/?confirm=1').status_code, 200)
        self.assertEqual(self.post('confirm', **dict(data,password='incorrect')).status_code, 400)
        self.register.assert_not_called()
        self.assertEqual(self.post('confirm', **data).json(), {'email': self.email})
        self.register.assert_called_once_with(self.email, 'MoonCat', self.credentials['password'], self.details(13))
        self.assertEqual(self.post('confirm', **data).status_code, 410)

    def test_signup_draft_and_retried_confirmation_delivery(self):
        project = dict(id='block-1234', task='image', stacks=[{'blocks': [{'type':'train'}]}])
        data = dict(email=self.email, requestId=str(uuid.uuid4()), draft=json.dumps(project))
        for _ in range(2):
            self.assertEqual(self.post('send-link', **data).json(), {'sent':True})
        self.send.assert_called_once()
        self.register.assert_not_called()
        token = next(iter(server.confirmations))
        self.assertEqual(self.post('confirm', token=token, password=self.credentials['password']).status_code, 200)
        self.assertEqual(self.register.call_args.kwargs['draft'], (project['id'], data['draft']))

    def test_invalid_draft_id_cannot_select_a_different_cloud_path(self):
        draft = json.dumps(dict(id='other/invalid', task='image', stacks=[]))
        self.assertEqual(self.post('send-link', email=self.email, draft=draft).status_code, 400)
        self.send.assert_not_called()

    def test_initial_project_is_private_to_new_uid(self):
        db, tx, name = [unittest.mock.MagicMock() for _ in range(3)]
        name.get.return_value.to_dict.return_value = {}
        server.registry._reserve.to_wrap(tx, db, name, None, 'new-uid', 'MoonCat',
                                         None, None, ('block-1234', 'example'))
        ref = db.collection('users').document('new-uid').collection('projects').document('block-1234')
        tx.create.assert_called_once_with(ref, {'project': 'example'})

    def test_link_resend_and_expiry(self):
        original = self.link(20)
        self.assertEqual(self.post('send-link', email=self.email, age=20).status_code, 429)
        server.deliveries.clear()
        current = self.link(20)
        self.assertEqual(self.post('confirm', **original).status_code, 410)
        server.confirmations[current['token']]['expires'] = 0
        self.assertEqual(self.post('confirm', **current).status_code, 410)
        self.register.assert_not_called()

    def guardian_request(self):
        guardian = 'guardian@example.org'
        result = self.post('parent-request', email=guardian).json()
        self.assertTrue(result['sent'])
        self.assertNotIn(self.credentials['password'], str(server.permissions))
        message = self.send.call_args.args[0]
        self.assertEqual(message['To'], guardian)
        link = re.search(r'http://localhost:\d+/\?parent=1#([\w-]{43})',message.get_content())
        self.assertIsNotNone(link)
        self.assertNotIn(link[1], str(result))
        self.assertNotIn('private@example.org', str(message))
        self.assertNotIn(self.email, str(message))
        self.lookup.assert_not_called()
        return link[1]

    def test_approval_and_activation(self):
        token = self.guardian_request()
        self.assertEqual(self.post('review', token=token).json()['account'], '@MoonCat')
        self.reserve.assert_not_called()
        self.assertEqual(self.post('login', **self.credentials).status_code, 401)
        self.assertEqual(self.post('username', username='moONCAT').status_code, 409)
        self.assertTrue(self.post('decision', token=token, decision='approve').json()['approved'])
        self.assertEqual(self.send.call_count, 2)
        self.assertEqual(self.send.call_args.args[0]['To'], 'guardian@example.org')
        self.assertEqual(self.post('decision', token=token, decision='approve').status_code, 410)
        alias, username, uid, verifier = self.reserve.call_args.args
        self.assertEqual(self.reserve.call_args.kwargs['details'], dict(**self.details(10), guardian='guardian@example.org'))
        self.assertEqual((alias, username), (server.registry.child_identifier(uid), 'MoonCat'))
        self.owner.return_value = uid
        with patch('server.registry.refs') as refs, patch('server.auth.create_user') as create, \
                patch('server.auth.get_user', side_effect=server.auth.UserNotFoundError('No match')):
            profile = unittest.mock.MagicMock()
            refs.return_value = (None, profile, None)
            profile.get.return_value.to_dict.return_value = dict(uid=uid, username=username, verifier=verifier)
            self.assertEqual(self.post('login', username=username, password='wrong password').status_code, 401)
            create.assert_not_called()
            self.assertEqual(self.post('login', **self.credentials).json(), {'email': alias})
            self.assertEqual(create.call_args.kwargs['password'], self.credentials['password'])
            self.assertEqual(create.call_args.kwargs['display_name'], username)
            profile.set.assert_called_once_with({'uid': uid})

    def test_registration_conflict_can_retry_with_new_name(self):
        data = self.link()
        self.register.side_effect = [server.HTTPException(409,server.registry.TAKEN),None]
        self.assertEqual(self.post('confirm', **data).status_code,409)
        self.credentials['username'] = 'MoonCat2'
        server.deliveries.clear()
        self.assertEqual(self.post('confirm', **self.link()).status_code,200)
        self.register.assert_called_with(self.email,'MoonCat2',self.credentials['password'],self.details(13))
        self.assertEqual(self.send.call_count,2)

    def test_decline_and_expiry_never_activate(self):
        token = self.guardian_request()
        self.assertFalse(self.post('decision',token=token,decision='decline').json()['approved'])
        self.assertEqual(self.post('decision',token=token,decision='approve').status_code,410)
        server.deliveries.clear()
        token = self.guardian_request()
        server.permissions[token]['expires'] = 0
        self.assertEqual(self.post('review',token=token).status_code,410)
        self.assertEqual(self.post('decision',token=token,decision='approve').status_code,410)
        self.reserve.assert_not_called()

    def test_retry_guardian_receipt(self):
        token = self.guardian_request()
        self.send.side_effect = [OSError('delivery failed'), None]
        self.assertEqual(self.post('decision',token=token,decision='approve').status_code,503)
        self.assertTrue(self.post('decision',token=token,decision='approve').json()['approved'])
        self.reserve.assert_called_once()
        self.assertEqual(self.send.call_args.args[0]['To'], 'guardian@example.org')

    def test_public_link_and_host(self):
        with patch.dict(os.environ, NEUROLAB_PUBLIC_URL='https://lab.example.org/'):
            result = self.client.post('/signup/parent-request', headers={'Host':'other.example.org'},
                json=dict(email='guardian@example.org',**self.credentials, **self.details(10)))
            self.assertEqual(result.status_code,200)
            self.assertIn('https://lab.example.org/?parent=1#',self.send.call_args.args[0].get_content())

    def test_delivery_off_and_failure(self):
        with patch.dict(os.environ,clear=True):
            self.assertEqual(self.post('send-link',email=self.email).status_code,503)
        server.deliveries.clear()
        self.smtp.side_effect=OSError('private@example.org')
        response = self.post('send-link',email=self.email)
        self.assertEqual(response.status_code,503)
        self.assertNotIn('private@example.org',response.text)
        self.assertFalse(server.confirmations)
        self.assertEqual(self.post('send-link',email='a@example.org\\nCc:x@y.org').status_code,400)
