"""Account settings and recovery tests. No real credentials or email."""
from datetime import date
import os
import re
import time
from types import SimpleNamespace
import unittest
from unittest.mock import MagicMock, patch

from fastapi.testclient import TestClient

import server
import profile_service as profiles
import signup_registry as registry


def details(years):
    return dict(firstName='Test', lastName='Learner', birthday=f'{date.today().year-years}-01-01')


class ProfileTests(unittest.TestCase):
    def setUp(self):
        profiles.links.clear()
        server.deliveries.clear()
        server.attempts.clear()
        self.client = TestClient(server.app)
        self.enterContext(patch.dict(os.environ, {k: 'sample' for k in server.MAIL_KEYS}))
        self.send = self.enterContext(patch('server.send_mail'))
        self.db = self.enterContext(patch('profile_service.database')).return_value
        self.guardian = 'guardian@example.org'
        self.people = {
            'adult': SimpleNamespace(email=self.guardian, uid='adult', display_name='Parent', disabled=False),
            'one': SimpleNamespace(email=registry.child_identifier('one'), uid='one', display_name='Moon', disabled=False),
            'two': SimpleNamespace(email=registry.child_identifier('two'), uid='two', display_name='Star', disabled=False)
        }
        self.data = {'one': dict(**details(12), guardian=self.guardian),
                     'two': dict(**details(13), guardian=self.guardian), 'adult': details(35)}
        self.enterContext(patch('profile_service.details_for', side_effect=self.data.get))
        self.get_user = self.enterContext(patch('profile_service.auth.get_user', side_effect=lambda uid, **kw: self.people[uid]))
        self.lookup = self.enterContext(patch('profile_service.auth.get_user_by_email',return_value=self.people['adult']))
        self.update = self.enterContext(patch('profile_service.auth.update_user'))
        self.claims = self.enterContext(patch('profile_service.auth.verify_id_token'))
        self.claims.return_value = dict(uid='one',auth_time=time.time())
        self.ref = registry.profile_ref(self.db, 'one')
        self.ref.get.return_value.to_dict.return_value = {'children':['one','two']}

    def post(self, route, **data):
        return self.client.post('/signup/'+route, json=data)

    def action(self, link, **data):
        kind, token = link.split('?account=')[1].split('#')
        return self.post('action', action=kind, token=token, **data)

    def test_recovery_handles_siblings_and_parent_in_one_message(self):
        result = self.post('recover', email=self.guardian)
        self.assertEqual(result.json(), {'requested': True})
        self.send.assert_called_once()
        address, _, message = self.send.call_args.args
        self.assertEqual(address,self.guardian)
        self.assertNotIn('.invalid',message)
        links = dict(re.findall(r'@(\w+)\n(http://localhost:\d+/\?account=reset#[\w-]{43})',message))
        self.assertEqual(set(links), {'Parent','Moon','Star'})
        html = self.send.call_args.kwargs['html_body']
        for name, url in links.items():
            self.assertIn(f'href="{url}"', html)
            self.assertIn(f'Reset password for @{name}</a>', html)
        link = links['Moon']
        self.assertEqual(self.action(link, password='short').status_code,400)
        self.assertEqual(self.action(link.replace('reset','email')).status_code,410)
        self.update.assert_not_called()
        self.assertTrue(self.action(link, password='example password').json()['done'])
        self.update.assert_called_once_with('one',password='example password',app=registry.app)
        self.assertEqual(self.action(link, password='example password').status_code,410)
        self.assertTrue(self.action(links['Parent'],password='second password').json()['done'])
        self.assertEqual(self.update.call_args.args[0],'adult')

    def test_failed_resend_reports_error_and_preserves_last_delivered_link(self):
        previous = profiles.issue('http://localhost', 'reset', 'adult', address=self.guardian)
        self.send.side_effect = server.HTTPException(503, 'Provider unavailable')
        result = self.post('recover', email=self.guardian)
        self.assertEqual(result.status_code, 503)
        self.assertIn('try again', result.json()['detail'])
        self.assertEqual(len(profiles.links), 1)
        self.assertEqual(self.action(previous, password='replacement password').status_code, 200)

    def test_successful_resend_replaces_old_link(self):
        previous = profiles.issue('http://localhost', 'reset', 'adult', address=self.guardian)
        self.assertEqual(self.post('recover', email=self.guardian).status_code, 200)
        self.assertEqual(self.action(previous, password='replacement password').status_code, 410)
        self.assertEqual(len(profiles.links), 3)

    def test_lookup_failure_does_not_show_success(self):
        self.lookup.side_effect = TimeoutError()
        self.assertEqual(self.post('recover', email=self.guardian).status_code, 503)
        self.send.assert_not_called()

    def test_unknown_inbox_and_removed_guardian_receive_no_links(self):
        self.lookup.side_effect = server.auth.UserNotFoundError('missing')
        self.assertEqual(self.post('recover',email='unknown@example.org').json(),{'requested':True})
        self.send.assert_not_called()
        url = profiles.issue('http://localhost', 'reset', 'one', address=self.guardian)
        self.data['one'].pop('guardian')
        self.people['one'].email = 'new@example.org'
        self.assertEqual(self.action(url,password='sample password').status_code,410)
        self.update.assert_not_called()

    def test_expired_link_and_replaced_link(self):
        old = profiles.issue('http://localhost','reset','adult',address=self.guardian)
        new = profiles.issue('http://localhost','reset','adult',address=self.guardian)
        self.assertEqual(self.action(old,password='sample password').status_code,410)
        next(iter(profiles.links.values()))['expires'] = 0
        self.assertEqual(self.action(new,password='sample password').status_code,410)
        self.update.assert_not_called()

    def test_approval_before_first_login(self):
        self.get_user.side_effect = server.auth.UserNotFoundError('pending')
        self.update.side_effect = server.auth.UserNotFoundError('pending')
        ref = MagicMock()
        ref.get.return_value.to_dict.return_value = dict(uid='one',username='Moon',verifier='old')
        url = profiles.issue('http://localhost','reset','one',address=self.guardian)
        with patch('profile_service.registry.refs',return_value=(self.db,ref,None)), \
                patch('profile_service.reset_before_login') as reset:
            self.assertEqual(self.action(url,password='sample password').status_code,200)
            self.assertTrue(registry.hasher.verify(reset.call_args.args[-1], 'sample password'))

    def test_birthday_and_authorization(self):
        self.assertEqual(profiles.age('2012-08-12', date(2025,8,11)),12)
        self.assertEqual(profiles.age('2012-08-12', date(2025,8,12)),13)
        result = self.post('profile',token='sample').json()
        self.assertFalse(result['ready'])
        self.assertEqual(result['email'],'')
        self.assertNotIn('guardian',result)
        self.claims.return_value['auth_time'] = 0
        self.assertEqual(self.post('edit',token='sample',**details(10)).status_code,401)
        self.claims.side_effect = ValueError()
        self.assertEqual(self.post('profile',token='bad').status_code,401)

    def test_age_cannot_be_bypassed_with_an_edit(self):
        self.assertEqual(self.post('edit',token='user',email='new@example.org',**details(12)).status_code,403)
        self.assertEqual(self.post('edit',token='user',email='new@example.org',**details(18)).status_code,400)
        self.send.assert_not_called()
        self.assertEqual(self.post('edit',token='user',**details(14)).status_code,200)
        self.assertEqual(self.send.call_args.args[0],self.guardian)
        self.assertNotIn('birthday',self.ref.set.call_args.args[0])
        self.ref.update.assert_not_called()
        self.assertTrue(self.action(self.send.call_args.args[-1].split('\n\n')[1]).json()['done'])
        self.ref.update.assert_called_once_with({'birthday':details(14)['birthday']})

    def test_personal_email_must_differ_from_guardian(self):
        self.claims.return_value['uid'] = 'two'
        for address in (self.guardian, '  GUARDIAN@Example.org  '):
            result = self.post('edit', token='user', email=address, **details(13))
            self.assertEqual(result.status_code, 400)
            self.assertIn('different', result.json()['detail'])
        self.send.assert_not_called()
        self.ref.set.assert_not_called()
        self.update.assert_not_called()

    def test_existing_link_cannot_switch_to_guardian_email(self):
        url = profiles.issue('http://localhost', 'email', 'two',
                             original=self.people['two'].email, email=self.guardian.upper())
        self.assertEqual(self.action(url).status_code, 400)
        self.update.assert_not_called()
        self.db.batch.return_value.commit.assert_not_called()

    def test_email_must_be_verified_before_recovery_switches(self):
        self.claims.return_value['uid']='two'
        self.assertTrue(self.post('profile',token='sample').json()['ready'])
        dest = 'new@example.org'
        self.assertEqual(self.post('edit',token='user',email=dest,**details(13)).status_code,200)
        self.assertEqual(self.send.call_args.args[0],dest)
        self.update.assert_not_called()
        url = self.send.call_args.args[-1].split('\n\n')[1]
        self.assertEqual(self.action(url).status_code,200)
        self.update.assert_called_once_with('two',email=dest,email_verified=True,app=registry.app)
        self.db.batch.return_value.commit.assert_called_once()
        self.assertEqual(self.action(url).status_code,410)

    def test_legacy_child_needs_a_confirmed_guardian_first(self):
        self.data['one'] = {}
        self.assertTrue(self.post('profile',token='user').json()['missingGuardian'])
        response = self.post('edit',token='user',email=self.guardian,**details(12))
        self.assertEqual(response.status_code,200)
        pending = self.post('profile', token='user').json()
        self.assertTrue(pending['guardianPending'])
        self.assertEqual(pending['guardianHint'], 'g***@example.org')
        self.assertEqual(pending['firstName'], 'Test')
        self.assertNotIn(self.guardian, str(pending))
        self.assertNotIn('guardian', self.data['one'])
        self.db.batch.return_value.commit.assert_not_called()
        self.assertEqual(self.action(self.send.call_args.args[-1].split('\n\n')[1]).status_code,200)
        self.db.batch.return_value.commit.assert_called_once()

    def test_pending_guardian_link_expiry_restores_setup(self):
        self.data['one'] = {}
        self.post('edit', token='user', email=self.guardian, **details(12))
        next(iter(profiles.links.values()))['expires'] = 0
        profile = self.post('profile', token='user').json()
        self.assertTrue(profile['missingGuardian'])
        self.assertFalse(profile.get('guardianPending'))
        self.assertNotIn('guardianHint', profile)
