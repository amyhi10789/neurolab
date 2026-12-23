"""Public project snapshots. Only this server writes the community collection."""
import hashlib
import json
import math
import secrets
from typing import Literal

from fastapi import APIRouter, HTTPException
from firebase_admin import firestore
from pydantic import BaseModel, Field

import profile_service as profiles
import signup_registry as registry

router = APIRouter(prefix='/community')
DATASETS = {'classification': ('iris', 'penguins', 'titanic'),
            'regression': ('housing', 'students', 'pizza'), 'image': ('mnist', 'catsdogs'),
            'rl': ('gridworld', 'traps')}
BLOCKS = set('train control linear identity flatten unflatten conv2d convtranspose2d relu leakyrelu '
             'sigmoid tanh softmax gelu elu maxpool2d avgpool2d adaptiveavgpool2d batchnorm1d '
             'batchnorm2d layernorm dropout dropout2d'.split())
NUMBERS = set('in_features out_features dim in_channels out_channels kernel_size stride padding '
              'negative_slope alpha num_features normalized_shape p epochs batch_size learning_rate weight_decay momentum episodes discount'.split())


def snapshot(project):
    """Copy only displayable block data. Never expose account data or arbitrary saved fields."""
    def number(n):
        if type(n) not in (int, float) or not math.isfinite(n) or abs(n) > 10000000:
            raise ValueError()
        return n

    try:
        task = project['task']
        title = project['title'].strip()
        if task not in DATASETS or not 1 <= len(title) <= 100:
            raise ValueError()
        stacks = []
        count = 0
        for stack in project['stacks']:
            blocks = []
            for raw in stack['blocks']:
                kind = raw['type']
                count += 1
                if kind not in BLOCKS or count > 500:
                    raise ValueError()
                block = dict(type=kind, id=f'piece-{count}')
                for key in NUMBERS.intersection(raw):
                    block[key] = '' if key == 'stride' and raw[key] == '' else number(raw[key])
                for key in ('output_size', 'unflattened_size'):
                    if key in raw:
                        if not 1 <= len(raw[key]) <= 5:
                            raise ValueError()
                        block[key] = [number(n) for n in raw[key]]
                if 'bias' in raw:
                    block['bias'] = bool(raw['bias'])
                if kind == 'gelu':
                    block['approximate'] = 'tanh' if raw.get('approximate') == 'tanh' else 'none'
                if kind == 'control':
                    dataset = raw.get('dataset')
                    optimizer = raw.get('optimizer', 'Adam')
                    if dataset and dataset not in DATASETS[task] or optimizer not in ('Adam', 'AdamW', 'SGD', 'RMSprop'):
                        raise ValueError()
                    block.update(dataset=dataset or None, optimizer=optimizer, nesterov=bool(raw.get('nesterov')),
                                 random_traps=bool(raw.get('random_traps')))
                blocks.append(block)
            if blocks:
                stacks.append(dict(x=number(stack['x']), y=number(stack['y']), blocks=blocks))
        if not count:
            raise ValueError()
        return dict(task=task, title=title, stacks=stacks,
                    mode='advanced' if project.get('mode') == 'advanced' else 'simple')
    except (ValueError, KeyError, AttributeError, TypeError, OverflowError):
        raise HTTPException(400, 'Check the project name and blocks. Publish between 1 and 500 blocks.') from None


def collection():
    return firestore.client(registry.app).collection('communityProjects')


class Page(BaseModel):
    after: str = Field(default='', pattern=r'^(?:[a-f0-9]{64})?$')


def credited(items):
    # Resolve current usernames in one read. Never send private lookup keys.
    db = firestore.client(registry.app)
    keys = {item['creator'] for item in items if item.get('creator')}
    refs = [db.collection('creatorNames').document(key) for key in keys]
    names = {doc.id: doc.get('username') for doc in db.get_all(refs, timeout=8) if doc.exists} if refs else {}
    result = []
    for item in items:
        public = dict(item)
        key = public.pop('creator', None)
        public['username'] = names.get(key, public.get('username'))
        result.append(public)
    return result


@router.post('/list')
@registry.cloud_operation
def gallery(page: Page):
    # The signup service can read individual documents, but has no permission
    # to enumerate collections. Pages contain only sanitized public summaries.
    docs = collection()
    cursor = page.after or (docs.document('latest').get(timeout=8).to_dict() or {}).get('head')
    for _ in range(10):
        if not cursor:
            break
        data = docs.document(cursor).get(timeout=8).to_dict() or {}
        cursor = data.get('next', '')
        if data.get('items'):
            return dict(items=credited(data['items']), next=cursor)
    return dict(items=[], next=cursor or '')


class Link(BaseModel):
    id: str = Field(pattern=r'^[a-f0-9]{64}$')


@router.post('/open')
@registry.cloud_operation
def open_public(link: Link):
    data = collection().document(link.id).get(timeout=8).to_dict() or {}
    if 'snapshot' not in data:
        raise HTTPException(404, 'This project is no longer published.')
    project = json.loads(data['snapshot'])
    return credited([project])[0]


def owner_index(owner):
    return collection().document('owner-' + hashlib.sha256(owner.encode()).hexdigest())


@router.post('/mine')
@registry.cloud_operation
def mine(session: profiles.Session):
    user = profiles.current_user(session)
    owned = owner_index(user.uid).get(timeout=8).to_dict() or {}
    if not owned:
        return {}
    # A public snapshot can be removed independently of a user's private copy.
    db = firestore.client(registry.app)
    refs = [collection().document(key) for key in owned.values()]
    live = {doc.id for doc in db.get_all(refs, field_paths=['page'], timeout=8)
            if (doc.to_dict() or {}).get('page')}
    return {source: key for source, key in owned.items() if key in live}


class Publication(profiles.Session):
    source: str = Field(pattern=r'^[A-Za-z0-9_-]{1,128}$')
    action: Literal['publish', 'unpublish']


@firestore.transactional
def change_publication(tx, db, user, source, action):
    owner = user.uid
    # Only the authenticated user's private document can supply the blocks.
    key = hashlib.sha256(f'{owner}/{source}'.encode()).hexdigest()
    docs = collection()
    target = docs.document(key)
    index = owner_index(owner)
    mine = index.get(transaction=tx).to_dict() or {}
    prior = target.get(transaction=tx).to_dict() or {}
    latest = docs.document('latest')
    page_id = prior.get('page') or (latest.get(transaction=tx).to_dict() or {}).get('head')
    page_ref = docs.document(page_id) if page_id else None
    page = (page_ref.get(transaction=tx).to_dict() or {}) if page_ref else {}
    items = [item for item in page.get('items', []) if item['id'] != key]
    if action == 'unpublish':
        if source in mine:
            mine.pop(source)
            if prior.get('page'):
                tx.set(page_ref, dict(page, items=items))
            tx.set(index, mine)
            tx.set(target, {})  # replace all snapshot fields, including the title
        return {'id': None}

    private = db.collection('users').document(owner).collection('projects').document(source).get(transaction=tx)
    if not private.exists:
        raise HTTPException(404, 'Save this project to your account first.')
    project = snapshot(json.loads(private.get('project')))
    username, _ = registry.verified_handle(db, user, tx)
    credit = dict(creator=registry.creator_ref(db, owner).id, username=username)
    project.update(credit)
    if not page_id or len(items) >= 12:
        page = {'next': page_id or ''}
        page_id = secrets.token_hex(32)
        page_ref = docs.document(page_id)
        tx.set(latest, {'head': page_id})
        items = []
    items.insert(0, dict(id=key, title=project['title'], task=project['task'], **credit,
                         count=sum(len(s['blocks']) for s in project['stacks'])))
    mine[source] = key
    tx.set(page_ref, dict(page, items=items))
    tx.set(index, mine)
    tx.set(target, dict(page=page_id, snapshot=json.dumps(project)))
    return {'id': key}


@router.post('/manage')
@registry.cloud_operation
def manage(request: Publication):
    user = profiles.current_user(request)
    db = firestore.client(registry.app)
    return change_publication(db.transaction(), db, user, request.source, request.action)