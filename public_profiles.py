"""Public profiles: a picture, a short bio and the projects a student has published.

Search also covers the titles of published projects. Those come from the gallery's own pages (12 per page),
read in order and reused for a minute, so nothing extra has to be kept up to date.

Everything here is stored in single documents, because the signup service can read and write individual
documents but is not allowed to list collections:

  publicProfiles/{sha256(uid)}   bio, picture choice, hidden flag. Only this server writes it.
  profileIndex/g-{two letters}   usernames containing those two letters, so search can match any part of a name.
  profileReports/{auto id}       one document per report, for a person to review in the Firebase console.

Usernames still come from the existing usernames/{name} documents. Published projects come from the
community collection. A student's coach is read from their own saved coach, so it is always up to date.
"""
import base64
import hashlib
import io
import json
import logging
import os
import re
import threading
import time
from typing import Literal

from fastapi import APIRouter, HTTPException, Request
from firebase_admin import auth, firestore
from pydantic import BaseModel, Field

import community
import profile_service as profiles
import signup_registry as registry

router = APIRouter(prefix='/profiles')

BIO_LIMIT = 160
PHOTO_BYTES = 18000          # the page sends a 128 pixel square, normally 5 to 12 KB
STYLES = {'short', 'long', 'bob', 'pigtails', 'ponytail', 'bun', 'buns', 'curly', 'spiky'}
COACH_PARTS = ('hair', 'shirt', 'pants', 'shoes')
HEX = re.compile(r'#[0-9a-f]{6}')
# Emails, links, handles and anything that looks like a phone number.
CONTACT = re.compile(r'@\w|https?:|www\.|\.(?:com|net|org|io|me|gg|tv|xyz)\b|(?:\d[\s().+-]*){7,}', re.I)
SEARCH_LIMIT = 8
PROJECT_SEARCH_LIMIT = 6
CATALOG_SECONDS = 60          # how long the list of published titles is reused
CATALOG_PAGES = 100           # pages of 12; the newest 1,200 published projects are searchable
log = logging.getLogger(__name__)
PROJECT_LIMIT = 24


def database():
    return firestore.client(registry.app)


def profile_ref(db, uid):
    return db.collection('publicProfiles').document(hashlib.sha256(uid.encode()).hexdigest())


def name_ref(db, name):
    return db.collection('usernames').document(name.lower())


def coach_ref(db, uid):
    # Saved by the page next to a student's projects. Missing means the original coach.
    return db.collection('users').document(uid).collection('projects').document('coach-style')


def clean_coach(raw):
    result = {}
    if not isinstance(raw, dict):
        return result
    if raw.get('style') in STYLES:
        result['style'] = raw['style']
    for key in COACH_PARTS:
        value = raw.get(key)
        if isinstance(value, str) and HEX.fullmatch(value.lower()):
            result[key] = value.lower()
    return result


def saved_coach(doc):
    try:
        return clean_coach(json.loads((doc.to_dict() or {})['project']).get('coach'))
    except (KeyError, TypeError, ValueError):
        return {}


def clean_bio(text):
    bio = re.sub(r'\s+', ' ', text or '').strip()
    if len(bio) > BIO_LIMIT:
        raise HTTPException(400, f'Keep your bio to {BIO_LIMIT} characters or fewer.')
    if CONTACT.search(bio):
        raise HTTPException(400, 'Please leave out emails, phone numbers, links and @names. '
                                 'They keep you safe, and they aren’t needed here.')
    return bio


def clean_photo(data_url):
    match = re.fullmatch(r'data:image/jpeg;base64,([A-Za-z0-9+/]+={0,2})', data_url or '')
    if not match:
        raise HTTPException(400, 'Choose a picture file (JPEG, PNG or similar).')
    try:
        raw = base64.b64decode(match.group(1), validate=True)
    except ValueError:
        raise HTTPException(400, 'That picture couldn’t be read.') from None
    if len(raw) > PHOTO_BYTES or not raw.startswith(b'\xff\xd8\xff'):
        raise HTTPException(400, 'That picture is too large. Try another one.')
    try:
        from PIL import Image
    except ImportError:
        return data_url          # the page already re-saved it as a small JPEG, which drops hidden data
    try:
        image = Image.open(io.BytesIO(raw))
        image.load()
        if image.format != 'JPEG' or max(image.size) > 512:
            raise ValueError()
        image = image.convert('RGB')
        image.thumbnail((128, 128))
        out = io.BytesIO()
        image.save(out, 'JPEG', quality=85)      # re-encoding removes camera details such as a location
    except Exception:
        raise HTTPException(400, 'That picture couldn’t be read.') from None
    return 'data:image/jpeg;base64,' + base64.b64encode(out.getvalue()).decode()


def present(username, data, coach):
    """What other people may see. Never includes the account id."""
    data = data or {}
    photo = data.get('photo') if data.get('avatar') == 'photo' else ''
    result = dict(username=username, bio=data.get('bio', ''), avatar='photo' if photo else 'coach')
    if photo:
        result['photo'] = photo
    else:
        result['coach'] = coach or {}
    return result


def current_name(db, user):
    """The signed-in student's username, confirmed against the username records."""
    name = (auth.get_user(user.uid, app=registry.app).display_name or '').strip()
    owner = (name_ref(db, name).get(timeout=8).to_dict() or {}).get('uid') if name else None
    if owner != user.uid:
        raise HTTPException(409, 'We couldn’t confirm your username. Please log out and back in.')
    return name


def lookup(db, names, exact=None):
    """Public cards for usernames. Anyone who hid their profile is left out."""
    refs = [name_ref(db, name) for name in names]
    rows = {doc.id: doc.to_dict() or {} for doc in db.get_all(refs, timeout=8)} if refs else {}
    people = [(name, rows[name]) for name in names if rows.get(name, {}).get('uid')]
    if not people:
        return []
    profile_docs = db.get_all([profile_ref(db, row['uid']) for _, row in people], timeout=8)
    profile_data = {doc.id: doc.to_dict() or {} for doc in profile_docs}
    pairs = []
    for name, row in people:
        data = profile_data.get(profile_ref(db, row['uid']).id, {})
        if data.get('hidden'):
            continue
        if not data and name != exact:
            continue              # only the exact name of someone without a profile is shown
        pairs.append((name, row, data))
    coach_docs = db.get_all([coach_ref(db, row['uid']) for _, row, data in pairs
                             if data.get('avatar', 'coach') != 'photo'], timeout=8) if pairs else []
    coaches = {doc.reference.path: saved_coach(doc) for doc in coach_docs}
    return [present(row.get('username') or name, data, coaches.get(coach_ref(db, row['uid']).path))
            for name, row, data in pairs]


class Query(BaseModel):
    q: str = Field(max_length=40)


catalog = dict(at=0.0, items=[])
catalog_lock = threading.Lock()


def published_catalog():
    """Every published project's card (newest first), read page by page and reused briefly."""
    with catalog_lock:
        if catalog['at'] and time.time() - catalog['at'] < CATALOG_SECONDS:
            return catalog['items']
        docs = community.collection()
        cursor = (docs.document('latest').get(timeout=8).to_dict() or {}).get('head')
        items, seen = [], set()
        for _ in range(CATALOG_PAGES):
            if not cursor or cursor in seen:
                break
            seen.add(cursor)
            data = docs.document(cursor).get(timeout=8).to_dict() or {}
            items.extend(item for item in data.get('items', []) if isinstance(item, dict))
            cursor = data.get('next', '')
        catalog.update(at=time.time(), items=items)
        return items


def search_titles(text):
    needle = text.casefold()
    if len(needle) < 2:
        return []
    word = re.compile(r'\b' + re.escape(needle))
    hits = []
    for item in published_catalog():
        title = str(item.get('title', ''))
        low = title.casefold()
        if needle in low and item.get('id') and item.get('task'):
            # Titles that start with it first, then ones with a word that starts with it, then the rest.
            hits.append(((0 if low.startswith(needle) else 1 if word.search(low) else 2, low), item))
    hits.sort(key=lambda hit: hit[0])
    picked = [item for _, item in hits[:PROJECT_SEARCH_LIMIT]]
    return [dict(id=item['id'], title=str(item['title']), task=item['task'], count=item.get('count', 0),
                 username=item.get('username'))
            for item in (community.credited(picked) if picked else [])]


@router.post('/search')
@registry.cloud_operation
def search(query: Query):
    raw = ' '.join(query.q.split()).lstrip('@')
    people = []
    # Usernames have no spaces, so a query with spaces only looks for project titles.
    q = raw.casefold() if re.fullmatch(r'[A-Za-z0-9_]{2,20}', raw) else ''
    if q:
        db = database()
        bucket = db.collection('profileIndex').document('g-' + q[:2]).get(timeout=8).to_dict() or {}
        matches = {name for name in bucket.get('names', []) if q in name}
        # Best first: the exact name, then names that start with it, then names that contain it.
        names = sorted(matches, key=lambda name: (name != q, not name.startswith(q), name))
        if q not in matches:
            names.insert(0, q)                   # the exact name works even if the index hasn't caught up
        people = lookup(db, names[:SEARCH_LIMIT + 8], exact=q)[:SEARCH_LIMIT]
    try:
        projects = search_titles(raw)
    except Exception:                            # people search should still work if titles can't be read
        log.exception('Project title search failed')
        projects = []
    return dict(items=people, projects=projects)


class Who(BaseModel):
    username: str = Field(pattern=r'^[A-Za-z0-9_]{3,20}$')


def published(db, uid):
    owned = community.owner_index(uid).get(timeout=8).to_dict() or {}
    refs = [community.collection().document(key) for key in list(owned.values())[:PROJECT_LIMIT * 2]]
    items = []
    for doc in db.get_all(refs, field_paths=['page', 'snapshot'], timeout=8) if refs else []:
        data = doc.to_dict() or {}
        if not data.get('page') or not data.get('snapshot'):
            continue                                   # unpublished
        try:
            project = json.loads(data['snapshot'])
            items.append(dict(id=doc.id, title=str(project['title']), task=project['task'],
                              count=sum(len(stack['blocks']) for stack in project['stacks'])))
        except (KeyError, TypeError, ValueError):
            continue
    return sorted(items, key=lambda item: item['title'].casefold())[:PROJECT_LIMIT]


@router.post('/get')
@registry.cloud_operation
def view(who: Who):
    db = database()
    name = who.username.lower()
    row = name_ref(db, name).get(timeout=8).to_dict() or {}
    uid = row.get('uid')
    data = (profile_ref(db, uid).get(timeout=8).to_dict() or {}) if uid else {}
    if not uid or data.get('hidden'):
        raise HTTPException(404, 'We couldn’t find a profile with that username.')
    coach = saved_coach(coach_ref(db, uid).get(timeout=8)) if data.get('avatar', 'coach') != 'photo' else {}
    result = present(row.get('username') or who.username, data, coach)
    result['projects'] = published(db, uid)
    return result


@router.post('/mine')
@registry.cloud_operation
def mine(session: profiles.Session):
    user = profiles.current_user(session)
    db = database()
    name = current_name(db, user)
    data = ensure_profile(db, user.uid, name, profile_ref(db, user.uid).get(timeout=8).to_dict() or {})
    result = present(name, data, {})
    result.update(saved=customized(data), visible=not data.get('hidden', False))
    return result


def customized(data):
    # True once the student has set something up (an automatic default profile doesn't count).
    return bool(data.get('custom') or data.get('bio') or data.get('photo'))


class Save(profiles.Session):
    bio: str = Field(default='', max_length=400)
    avatar: Literal['coach', 'photo'] = 'coach'
    photo: str = Field(default='', max_length=30000)
    visible: bool = True


def grams(name):
    lowered = name.lower()
    return {lowered[i:i + 2] for i in range(len(lowered) - 1)}


def index_names(db, name, add):
    """Add or remove a username under every pair of letters it contains, e.g. 'robot' -> ro, ob, bo, ot."""
    change = firestore.ArrayUnion if add else firestore.ArrayRemove
    lowered = name.lower()
    for gram in grams(lowered):
        db.collection('profileIndex').document('g-' + gram).set({'names': change([lowered])}, merge=True)


def ensure_profile(db, uid, name, data):
    """Everyone is findable by username until they hide their profile. Called when someone logs in."""
    ref = profile_ref(db, uid)
    if not data:
        data = dict(username=name, bio='', avatar='coach', photo='', hidden=False, custom=False)
        ref.set(dict(data, updated=firestore.SERVER_TIMESTAMP))
        index_names(db, name, True)
    elif data.get('username') != name and not data.get('hidden'):
        ref.set({'username': name}, merge=True)        # they changed their username
        index_names(db, name, True)
        data = dict(data, username=name)
    return data


@router.post('/save')
@registry.cloud_operation
def save(request: Save):
    user = profiles.current_user(request)
    db = database()
    name = current_name(db, user)
    bio = clean_bio(request.bio)
    photo = clean_photo(request.photo) if request.avatar == 'photo' else ''
    if request.avatar == 'photo' and not photo:
        raise HTTPException(400, 'Choose a picture or use your coach.')
    profile_ref(db, user.uid).set(dict(
        username=name, bio=bio, avatar=request.avatar, photo=photo, hidden=not request.visible, custom=True,
        updated=firestore.SERVER_TIMESTAMP))
    index_names(db, name, request.visible)
    result = present(name, dict(bio=bio, avatar=request.avatar, photo=photo), {})
    result.update(saved=True, visible=request.visible)
    return result


class Report(BaseModel):
    username: str = Field(pattern=r'^[A-Za-z0-9_]{3,20}$')
    reason: Literal['picture', 'bio', 'other']


recent_reports = {}

# server.py sets this to its send_mail function, so a report also reaches a person by email.
mailer = None
REPORT_EMAIL = os.environ.get('NEUROLAB_REPORT_EMAIL', 'nrly.noreply@gmail.com')


def notify_report(username, reason):
    # Sent in the background and never allowed to fail the report: the report is already saved in Firestore.
    if not mailer:
        return

    def send():
        try:
            mailer(REPORT_EMAIL, f'NeuroLab profile report: @{username}',
                   f'Someone reported the profile @{username} for: {reason}.\n\n'
                   'Search for that username in NeuroLab to look at the profile. If it breaks the Community '
                   'Guidelines, hide or remove it in the Firebase console (profiles and profileReports).\n\n'
                   'Reports are anonymous, so there is no reporter to reply to.')
        except Exception as error:
            logging.getLogger('uvicorn.error').error('Report email failed: %s', type(error).__name__)

    threading.Thread(target=send, daemon=True).start()


@router.post('/report')
@registry.cloud_operation
def report(item: Report, request: Request):
    # A few reports per person per hour is plenty. Real reports are read by a person in the Firebase console.
    who = (request.headers.get('x-forwarded-for', '').split(',')[0].strip() or
           (request.client.host if request.client else 'unknown'))
    now = time.time()
    times = [t for t in recent_reports.get(who, []) if now - t < 3600]
    if len(times) >= 5:
        raise HTTPException(429, 'You’ve sent a few reports already. Please try again later.')
    recent_reports[who] = times + [now]
    if len(recent_reports) > 5000:
        recent_reports.clear()
    database().collection('profileReports').add(dict(
        username=item.username.lower(), reason=item.reason, time=firestore.SERVER_TIMESTAMP))
    notify_report(item.username, item.reason)
    return dict(ok=True)