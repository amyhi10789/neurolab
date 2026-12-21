"""Run with python -m unittest test_signup. Never sends email."""
import os
import re
import unittest
from unittest.mock import patch
from fastapi.testclient import TestClient
import server


class SignupTests(unittest.TestCase):
    def setUp(self):
        server.attempts.clear()
        server.deliveries.clear()
        server.challenges.clear()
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
        if path == 'send':
            kwargs.setdefault('username', 'MoonCat')
        if path in ('register', 'parent-request'):
            kwargs.update(self.credentials)
        return self.client.post('/signup/'+path, json=kwargs)

    def issue(self):
        result = self.post('send', email=self.email)
        self.assertEqual(result.status_code, 200)
        self.assertEqual(set(result.json()), {'challenge'})
        message = self.send.call_args.args[0]
        self.assertEqual(message['To'], self.email)
        code = re.search(r'[0-9]{6}', message.get_content()).group()
        return dict(challenge=result.json()['challenge'], code=code)

    def test_registered_email_stops_before_code(self):
        self.lookup.side_effect = None
        result = self.post('send', email='  ' + self.email + '  ')
        self.lookup.assert_called_once_with(self.email, app=server.lookup_app)
        self.assertEqual(result.status_code, 409)
        self.assertIn('already registered', result.json()['detail'])
        self.assertEqual(self.post('send', email=self.email).status_code, 409)
        self.send.assert_not_called()
        self.assertFalse(server.challenges)

    def test_duplicate_checks_are_rate_limited(self):
        self.lookup.side_effect = None
        for _ in range(10):
            self.assertEqual(self.post('send', email=self.email).status_code, 409)
        self.assertEqual(self.post('send', email=self.email).status_code, 429)
        self.assertEqual(self.lookup.call_count, 10)
        self.send.assert_not_called()

    def test_registration_takes_priority_over_recent_email(self):
        self.issue()
        self.lookup.side_effect = None
        response = self.post('send', email=self.email.upper())
        self.assertEqual(response.status_code, 409)
        self.assertIn('already registered', response.json()['detail'])
        self.assertEqual(self.send.call_count, 1)

    def test_lookup_failure_does_not_send(self):
        self.lookup.side_effect = server.GoogleAuthError('private error')
        result = self.post('send',email=self.email)
        self.assertEqual(result.status_code,503)
        self.assertNotIn('private error',result.text)
        self.send.assert_not_called()

    def test_verify_then_finish(self):
        pair = self.issue()
        self.assertEqual(self.post('check', **dict(pair, code='bad')).status_code,400)
        ticket = self.post('check',**pair).json()['ticket']
        self.assertEqual(self.post('check',**pair).status_code,400)
        self.assertEqual(self.post('register',email='other@example.org',ticket=ticket).status_code,400)
        self.assertTrue(self.post('register',email=self.email,ticket=ticket).json()['verified'])
        self.assertEqual(self.post('register',email=self.email,ticket=ticket).status_code,410)
        self.assertEqual(self.send.call_count,1)

    def guardian_request(self):
        ticket = self.post('check',**self.issue()).json()['ticket']
        self.assertEqual(self.post('parent-request',email=self.email,ticket=ticket).status_code,400)
        args = dict(email='guardian@example.org',ticket=ticket)
        result = self.post('parent-request',**args).json()
        self.assertTrue(result['sent'])
        self.assertNotIn(self.credentials['password'],str(server.permissions))
        self.assertEqual(self.post('parent-request',**args).status_code,410)
        message = self.send.call_args.args[0]
        self.assertEqual(message['To'], args['email'])
        link = re.search(r'http://localhost:\d+/\?parent=1#([\w-]{43})',message.get_content())
        self.assertIsNotNone(link)
        self.assertNotIn(link[1], str(result))
        self.assertNotIn('private@example.org',str(message))
        self.assertNotIn(self.email,str(message))
        return link[1]

    def test_approval_and_activation(self):
        token = self.guardian_request()
        self.assertEqual(self.client.get('/?parent=1').status_code, 200)
        self.assertEqual(self.post('review',token=token).json()['account'],'s•••@example.org')
        self.assertEqual(self.send.call_count,2)
        self.reserve.assert_not_called()
        self.assertEqual(self.post('send',email='other@example.org',username='moONCAT').status_code,409)
        self.assertTrue(self.post('decision',token=token,decision='approve').json()['approved'])
        self.assertEqual(self.send.call_count,4)
        receipt, notice = [call.args[0] for call in self.send.call_args_list[-2:]]
        self.assertEqual(receipt['To'],'guardian@example.org')
        self.assertIn('withdraw',receipt.get_content())
        self.assertEqual(notice['To'],self.email)
        self.assertIn('approved',notice['Subject'])
        self.assertIn('/#/login',notice.get_content())
        self.assertNotIn('activate',notice.get_content())
        self.assertNotIn(self.credentials['password'],notice.get_content())
        self.assertEqual(self.post('decision',token=token,decision='approve').status_code,410)
        self.assertEqual(self.send.call_count,4)
        child, username, uid, verifier = self.reserve.call_args.args
        self.assertEqual((child,username),(self.email,'MoonCat'))
        with patch('server.registry.refs') as refs, patch('server.auth.create_user') as create:
            profile = refs.return_value = (None, unittest.mock.MagicMock(), None)
            profile[1].get.return_value.to_dict.return_value = dict(uid=uid,username=username,verifier=verifier)
            self.assertFalse(self.post('first-login', email=child, password='wrong password').json()['ready'])
            create.assert_not_called()
            self.assertTrue(self.post('first-login', email=child, password=self.credentials['password']).json()['ready'])
            self.assertEqual(create.call_args.kwargs['password'],self.credentials['password'])
            self.assertEqual(create.call_args.kwargs['display_name'],username)
            profile[1].set.assert_called_once_with({'uid':uid})

    def test_taken_name_before_sending_code(self):
        self.available.side_effect = server.HTTPException(409, server.registry.TAKEN)
        result = self.post('send',email=self.email)
        self.assertEqual(result.status_code,409)
        self.assertIn('username',result.json()['detail'])
        self.send.assert_not_called()

    def test_registration_conflict_can_retry_with_new_name(self):
        ticket = self.post('check',**self.issue()).json()['ticket']
        self.register.side_effect = [server.HTTPException(409,server.registry.TAKEN),None]
        self.assertEqual(self.post('register',ticket=ticket,email=self.email).status_code,409)
        self.credentials['username'] = 'MoonCat2'
        self.assertEqual(self.post('register',ticket=ticket,email=self.email).status_code,200)
        self.register.assert_called_with(self.email,'MoonCat2',self.credentials['password'])
        self.assertEqual(self.send.call_count,1)

    def test_decline_does_not_notify_or_approve(self):
        token = self.guardian_request()
        self.assertFalse(self.post('decision',token=token,decision='decline').json()['approved'])
        self.assertEqual(self.post('decision',token=token,decision='approve').status_code,410)
        self.assertEqual(self.send.call_count,2)
        self.reserve.assert_not_called()

    def test_expired_request(self):
        token = self.guardian_request()
        server.permissions[token]['expires'] = 0
        self.assertEqual(self.post('review',token=token).status_code,410)
        self.assertEqual(self.post('decision',token=token,decision='approve').status_code,410)
        self.assertEqual(self.send.call_count,2)

    def test_retry_child_notification(self):
        token = self.guardian_request()
        self.send.side_effect = [None, OSError('delivery failed'), None]
        self.assertEqual(self.post('decision',token=token,decision='approve').status_code,503)
        self.assertTrue(self.post('decision',token=token,decision='approve').json()['approved'])
        self.reserve.assert_called_once()
        self.assertEqual(self.send.call_count,5)
        self.assertEqual(self.send.call_args.args[0]['To'],self.email)

    def test_public_link_and_host(self):
        with patch.dict(os.environ,NEUROLAB_PUBLIC_URL='https://lab.example.org/'):
            ticket = self.post('check',**self.issue()).json()['ticket']
            result = self.client.post('/signup/parent-request',headers={'Host':'other.example.org'},
                json=dict(email='guardian@example.org',ticket=ticket,**self.credentials))
            self.assertEqual(result.status_code,200)
            self.assertIn('https://lab.example.org/?parent=1#',self.send.call_args.args[0].get_content())

    def test_expiry_attempts_and_resend(self):
        pair = self.issue()
        self.assertEqual(self.post('send',email=self.email).status_code,429)
        server.deliveries.clear()
        other = self.issue()
        self.assertEqual(self.post('check',**pair).status_code,400)
        server.challenges[other['challenge']]['expires']=0
        self.assertEqual(self.post('check',**other).status_code,400)
        server.deliveries.clear()
        pair = self.issue()
        for _ in range(5):
            self.post('check',**dict(pair,code='bad'))
        self.assertEqual(self.post('check',**pair).status_code,400)

    def test_delivery_off_and_failure(self):
        with patch.dict(os.environ,clear=True):
            self.assertEqual(self.post('send',email=self.email).status_code,503)
        server.deliveries.clear()
        self.smtp.side_effect=OSError('private@example.org')
        response = self.post('send',email=self.email)
        self.assertEqual(response.status_code,503)
        self.assertNotIn('private@example.org',response.text)
        self.assertFalse(server.challenges)
        self.assertEqual(self.post('send',email='a@example.org\\nCc:x@y.org').status_code,400)
