import json
from types import SimpleNamespace
import unittest
from unittest.mock import MagicMock, patch

from fastapi.testclient import TestClient
import chat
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
        db.collection.side_effect = {'communityProjects':gallery,'users':users}.__getitem__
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

    def test_helper_is_served_and_local_key_stays_private(self):
        self.assertIn('id="chatLaunch"', self.client.get('/').text)
        self.assertEqual(self.client.get('/chat.js').status_code,200)
        self.assertEqual(self.client.get('/.env').status_code,404)
        with patch.dict(chat.os.environ,{},clear=True), patch.object(chat,'dotenv_values',return_value={'ANTHROPIC_API_KEY':'local'}):
            self.assertEqual(chat.chat_key(),'local')
            chat.os.environ['RENDER']='true'
            self.assertIsNone(chat.chat_key())
