import json
from types import SimpleNamespace
import unittest
from unittest.mock import MagicMock, patch

from fastapi.testclient import TestClient
import community
import server


class CommunityTests(unittest.TestCase):
    def setUp(self):
        self.client = TestClient(server.app)
        self.project = dict(task='image', title='Digit reader', private='hidden', stacks=[
            dict(x=10, y=20, blocks=[dict(type='train', id='old', email='private'),
                                     dict(type='control', dataset='mnist', epochs=4),
                                     dict(type='flatten'), dict(type='linear', in_features=784, out_features=10)])])

    def test_public_routes_only_return_display_fields(self):
        public = self.enterContext(patch.object(community, 'collection')).return_value
        public.document.return_value.get.return_value.to_dict.return_value = {'snapshot':json.dumps(community.snapshot(self.project))}
        key = '0' * 64
        result = self.client.post('/community/open', json={'id': key})
        self.assertEqual(result.status_code, 200)
        self.assertNotIn('private', result.text)
        self.assertNotIn('hidden', result.text)
        self.assertEqual(result.json()['stacks'][0]['blocks'][1]['dataset'], 'mnist')
        self.assertEqual(self.client.post('/community/manage', json={'source':'test','action':'publish'}).status_code,422)
        self.assertEqual(self.client.post('/community/mine', json={}).status_code,422)
        self.assertEqual(self.client.post('/community/open', json={'id':'../private'}).status_code,422)
        public.document.return_value.get.return_value.to_dict.return_value = None
        self.assertEqual(self.client.post('/community/open', json={'id':key}).status_code,404)

    @patch.object(community.profiles,'current_user')
    @patch.object(community.firestore,'client')
    def test_owner_scoped_snapshots(self, client, user):
        db = client.return_value
        private = MagicMock()
        private.get.return_value.get.return_value = json.dumps(self.project)
        users, gallery = MagicMock(), MagicMock()
        creators = MagicMock()
        creators.document.return_value.id = 'creator-id'
        db.collection.side_effect = {'communityProjects':gallery,'users':users,'creatorNames':creators}.__getitem__
        self.enterContext(patch.object(community.registry, 'verified_handle', return_value=('Moon',None)))
        users.document.return_value.collection.return_value.document.return_value = private
        records = {}
        def document(key):
            ref = MagicMock()
            ref.key = key
            ref.get.return_value.to_dict.side_effect = lambda: records.get(key)
            return ref
        gallery.document.side_effect = document
        tx = db.transaction.return_value
        tx.set.side_effect = lambda ref, data: records.update({ref.key:data})
        self.enterContext(patch.object(community, 'change_publication', community.change_publication.to_wrap))
        user.return_value = SimpleNamespace(uid='owner')
        payload = dict(source='block-123',action='publish',token='fake',owner='other')
        result = self.client.post('/community/manage', json=payload)
        self.assertEqual(result.status_code,200)
        users.document.assert_called_once_with('owner')
        key = result.json()['id']
        self.assertIn('snapshot', records[key])
        for i in range(12):
            self.client.post('/community/manage',json=dict(payload,source=f'block-{i}'))
        first = self.client.post('/community/list',json={}).json()
        self.assertEqual(len(first['items']),1)
        self.assertNotIn('snapshot',first['items'][0])
        self.assertNotIn('creator',first['items'][0])
        self.assertEqual(first['items'][0]['username'],'Moon')
        db.get_all.return_value = [SimpleNamespace(id='creator-id', exists=True, get=lambda _: 'Star')]
        renamed = self.client.post('/community/list',json={}).json()
        self.assertEqual(renamed['items'][0]['username'], 'Star')
        second = self.client.post('/community/list',json={'after':first['next']}).json()
        self.assertEqual(len(second['items']),12)
        self.assertEqual(second['items'][-1]['id'],key)
        payload['action']='unpublish'
        user.return_value = SimpleNamespace(uid='other')
        self.client.post('/community/manage', json=payload)
        self.assertIn('snapshot',records[key])
        user.return_value = SimpleNamespace(uid='owner')
        self.client.post('/community/manage', json=payload)
        self.assertEqual(records[key],{})

    def test_invalid_blocks(self):
        for block in [dict(type='unknown'),dict(type='linear',in_features='<script>'),
                      dict(type='control',dataset='not-a-dataset')]:
            self.project['stacks'][0]['blocks']=[block]
            with self.assertRaises(community.HTTPException):
                community.snapshot(self.project)

    def test_username_registry_and_login_follow_rename(self):
        registry = community.registry
        db, tx = MagicMock(), MagicMock()
        user = SimpleNamespace(uid='owner', display_name='Moon')
        rows = {'moon': dict(uid='owner',username='Moon'), 'taken':dict(uid='other')}
        def document(key):
            ref = MagicMock()
            ref.key = key
            ref.get.return_value.to_dict.side_effect = lambda: rows.get(key)
            return ref
        db.collection.return_value.document.side_effect = document
        tx.set.side_effect = lambda ref, value: rows.update({ref.key:value})
        rename = registry.rename_handle.to_wrap
        for bad in ('TaKeN','ab','real name','bad!'):
            with self.assertRaises(community.HTTPException):
                rename(tx, db, user, bad)
        tx.set.assert_not_called()
        rename(tx, db, user, 'Star_123')
        self.assertEqual(rows['star_123']['uid'],'owner')
        self.assertEqual(registry.verified_handle(db,user,tx)[0],'Star_123')
        with patch.object(registry.firestore,'client',return_value=db):
            self.assertIsNone(registry.username_owner('moon', login=True))
            self.assertEqual(registry.username_owner('Moon'),'owner')
            self.assertEqual(registry.username_owner('STAR_123', login=True),'owner')
        rename(tx, db, user, 'STAR_123')
        self.assertEqual(registry.verified_handle(db,user,tx)[0],'STAR_123')

    def test_username_edit_requires_recent_login(self):
        payload = {'username':'NewName','token':'fake'}
        with patch.object(community.profiles.auth,'verify_id_token', return_value={'uid':'owner','auth_time':0}):
            self.assertEqual(self.client.post('/signup/rename',json=payload).status_code,401)
