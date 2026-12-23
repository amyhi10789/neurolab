"""Community gallery: publish a copy of one of your projects so anyone can open and remix it.

Routes (all POST, JSON):
  /community/list    {after}                    -> {items: [{id, title, task, username}], next}
  /community/open    {id}                       -> the published project (view only)
  /community/mine    {token}                    -> {your project id: its public id}
  /community/manage  {token, source, action}    -> publish / unpublish one of your projects

Published copies live in the Firestore collection "community", one document per public id. Browsers can't
read or write that collection directly (the Firestore rules only open users/{uid}/projects), so everything
goes through this file, which checks the person's login token first.
"""
import hashlib
import json
import re
from functools import wraps
from typing import Literal

from fastapi import APIRouter, HTTPException
from firebase_admin import auth, firestore
from firebase_admin.exceptions import FirebaseError
from google.api_core.exceptions import GoogleAPIError
from google.auth.exceptions import GoogleAuthError
from pydantic import BaseModel, StrictStr

import signup_registry as registry

router = APIRouter(prefix='/community')

PAGE_SIZE = 20
MAX_PROJECT_CHARS = 800_000        # Firestore documents are limited to about 1 MiB
TASKS = {'classification', 'regression', 'image'}
PUBLIC_ID = re.compile(r'[a-f0-9]{64}')
UNAVAILABLE = 'Community is unavailable right now. Please try again.'


def collection():
    return firestore.client(registry.app).collection('community')


def cloud(fn):
    """Turn Firebase / network failures into a clean 503 the page can show."""
    @wraps(fn)
    def call(*args, **kwargs):
        try:
            return fn(*args, **kwargs)
        except HTTPException:
            raise
        except (GoogleAPIError, FirebaseError, GoogleAuthError, OSError, ValueError):
            raise HTTPException(503, UNAVAILABLE) from None
    return call


def verify(token):
    try:
        return auth.verify_id_token(token, app=registry.app)['uid']
    except (auth.InvalidIdTokenError, auth.RevokedIdTokenError, ValueError):
        raise HTTPException(401, 'Please log in again.') from None


def public_id(uid, source):
    # Deterministic, so "Update publication" keeps the same link, and unguessable without the uid.
    return hashlib.sha256(f'{uid}:{source}'.encode()).hexdigest()


def username_of(uid):
    try:
        return auth.get_user(uid, app=registry.app).display_name or ''
    except (FirebaseError, ValueError):
        return ''


class Page(BaseModel):
    after: StrictStr = ''


class Open(BaseModel):
    id: StrictStr


class Mine(BaseModel):
    token: StrictStr


class Manage(BaseModel):
    token: StrictStr
    source: StrictStr
    action: Literal['publish', 'unpublish']


@router.post('/list')
@cloud
def list_projects(data: Page):
    query = collection().order_by('created', direction=firestore.Query.DESCENDING)
    if data.after:
        if not PUBLIC_ID.fullmatch(data.after):
            raise HTTPException(400, 'Bad page.')
        cursor = collection().document(data.after).get()
        if cursor.exists:
            query = query.start_after(cursor)
    docs = list(query.limit(PAGE_SIZE).stream())
    items = []
    for doc in docs:
        row = doc.to_dict() or {}
        items.append({'id': doc.id, 'title': row.get('title', 'Untitled'), 'task': row.get('task', ''),
                      'username': row.get('username', '')})
    return {'items': items, 'next': docs[-1].id if len(docs) == PAGE_SIZE else ''}


@router.post('/open')
@cloud
def open_project(data: Open):
    if not PUBLIC_ID.fullmatch(data.id):
        raise HTTPException(404, 'Project not found.')
    doc = collection().document(data.id).get()
    if not doc.exists:
        raise HTTPException(404, 'Project not found.')
    row = doc.to_dict()
    project = json.loads(row['project'])
    project.pop('id', None)
    project['username'] = row.get('username', '')
    return project


@router.post('/mine')
@cloud
def my_publications(data: Mine):
    uid = verify(data.token)
    return {row.get('source'): doc.id
            for doc in collection().where('owner', '==', uid).stream()
            if (row := doc.to_dict()) and row.get('source')}


@router.post('/manage')
@cloud
def manage(data: Manage):
    uid = verify(data.token)
    public = public_id(uid, data.source)
    target = collection().document(public)
    if data.action == 'unpublish':
        existing = target.get()
        if existing.exists and (existing.to_dict() or {}).get('owner') == uid:
            target.delete()
        return {}          # unpublishing something that isn't published is fine

    saved = firestore.client(registry.app).collection('users').document(uid) \
        .collection('projects').document(data.source).get()
    if not saved.exists:
        raise HTTPException(400, 'Save your changes first.')
    raw = (saved.to_dict() or {}).get('project')
    project = json.loads(raw) if isinstance(raw, str) else raw
    if not isinstance(project, dict) or project.get('task') not in TASKS:
        raise HTTPException(400, 'This project can’t be published.')
    title = str(project.get('title') or project.get('project') or 'Untitled').strip()[:100] or 'Untitled'
    project['title'] = project['project'] = title
    text = json.dumps(project, separators=(',', ':'))
    if len(text) > MAX_PROJECT_CHARS:
        raise HTTPException(413, 'This project is too large to publish.')
    existing = target.get()
    created = (existing.to_dict() or {}).get('created') if existing.exists else None
    target.set({
        'owner': uid, 'source': data.source, 'title': title, 'task': project['task'],
        'username': username_of(uid), 'project': text,
        'created': created or firestore.SERVER_TIMESTAMP, 'updated': firestore.SERVER_TIMESTAMP,
    })
    return {'id': public}