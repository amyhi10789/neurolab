"""Private Firebase username reservations and first login after approval."""
import hashlib
import logging
import os
from pathlib import Path
import re
import requests
import uuid
from functools import wraps

from argon2 import PasswordHasher
from argon2.exceptions import VerificationError
import firebase_admin
from firebase_admin import auth, firestore
from firebase_admin.exceptions import FirebaseError
from google.api_core.exceptions import GoogleAPIError
from google.auth.exceptions import GoogleAuthError
from fastapi import HTTPException


if os.environ.get('RENDER') and Path('/etc/secrets/firebase-admin.json').is_file():
    os.environ.setdefault('GOOGLE_APPLICATION_CREDENTIALS', '/etc/secrets/firebase-admin.json')
elif os.environ.get('LOCALAPPDATA'):
    config = Path(os.environ['LOCALAPPDATA']) / 'NeuroLab/signup/application_default_credentials.json'
    if config.is_file():
        os.environ.setdefault('GOOGLE_APPLICATION_CREDENTIALS', str(config))

app = firebase_admin.initialize_app(options={
    'projectId': 'neurolab-dcdc8', 'httpTimeout': 10
}, name='account-signup')
hasher = PasswordHasher()
NAME = re.compile(r'[a-zA-Z0-9_]{3,20}')
TAKEN = 'This username is already taken. Try another one.'
REGISTERED = 'This email is already registered. Try logging in.'


def cloud_operation(fn):
    @wraps(fn)
    def call(*args, **kwargs):
        try:
            return fn(*args, **kwargs)
        except auth.EmailAlreadyExistsError:
            raise HTTPException(409, REGISTERED) from None
        except (GoogleAPIError, FirebaseError, GoogleAuthError, OSError, ValueError) as error:
            # Shows the real reason in the server window. Never logs emails or passwords.
            logging.getLogger('uvicorn.error').error('Account service failed: %s', type(error).__name__)
            raise HTTPException(503, 'Could not reach the account service. Please try again.') from None
    return call


def refs(email, username=None):
    db = firestore.client(app)
    key = hashlib.sha256(email.strip().casefold().encode()).hexdigest()
    profile = db.collection('approvedSignups').document(key)
    if username is None:
        return db, profile, None
    if not NAME.fullmatch(username):
        raise HTTPException(400, 'Choose 3 to 20 letters, numbers or underscores.')
    return db, profile, db.collection('usernames').document(username.lower())


@cloud_operation
def username_owner(username, *, login=False):
    _, _, name = refs('', username)
    row = name.get(timeout=8).to_dict() or {}
    return None if login and row.get('retired') else row.get('uid')


def child_identifier(uid):
    # Firebase password sign-in needs an email-shaped ID. This domain cannot receive mail.
    return f'{uid}@children.neurolab.invalid'


def profile_ref(db, uid):
    return db.collection('accountProfiles').document(uid)


def guardian_ref(db, email):
    key = hashlib.sha256(email.strip().casefold().encode()).hexdigest()
    return db.collection('guardianAccounts').document(key)


def write_details(writer, db, uid, details):
    writer.set(profile_ref(db, uid), details, merge=True)
    if details.get('guardian'):
        writer.set(guardian_ref(db, details['guardian']),
                   {'children': firestore.ArrayUnion([uid])}, merge=True)


@cloud_operation
def available(email, username):
    db, profile, name = refs(email, username)
    for doc in db.get_all([profile, name], timeout=8):
        data = doc.to_dict() or {}
        if doc.reference.path == profile.path and data.get('verifier'):
            raise HTTPException(409, REGISTERED)
        if doc.reference.path == name.path and data.get('uid'):
            raise HTTPException(409, TAKEN)


@firestore.transactional
def _reserve(tx, db, name, profile, uid, username, verifier, details, draft=None):
    owner = (name.get(transaction=tx).to_dict() or {}).get('uid')
    if owner and owner != uid:
        raise HTTPException(409, TAKEN)
    if profile is not None:
        current = profile.get(transaction=tx).to_dict() or {}
        if current.get('uid') == uid:
            return
        if current.get('verifier'):
            raise HTTPException(409, REGISTERED)
        if verifier:
            tx.set(profile, dict(uid=uid, username=username, verifier=verifier))
    if not owner:
        tx.set(name, dict(uid=uid, username=username))
    if details:
        write_details(tx, db, uid, details)
    if draft:
        project_id, body = draft
        tx.create(db.collection('users').document(uid).collection('projects').document(project_id),
                  {'project': body})


@cloud_operation
def reserve(email, username, uid, verifier=None, existing=False, details=None, draft=None):
    db, profile, name = refs(email, username)
    _reserve(db.transaction(), db, name, None if existing else profile, uid, username, verifier, details, draft)


@firestore.transactional
def _release(tx, name, uid):
    if (name.get(transaction=tx).to_dict() or {}).get('uid') == uid:
        tx.set(name, {'uid': None})


@cloud_operation
def register(email, username, password, details, draft=None):
    uid = uuid.uuid4().hex
    reserve(email, username, uid, details=details, draft=draft)
    try:
        auth.create_user(uid=uid, email=email, email_verified=True, display_name=username,
                         password=password, app=app)
    except (FirebaseError, ValueError, GoogleAuthError, OSError):
        # A timed-out create may have succeeded. Keep the reservation if it did.
        try:
            if auth.get_user_by_email(email, app=app).uid == uid:
                return
        except auth.UserNotFoundError:
            pass
        db, _, name = refs(email, username)
        _release(db.transaction(), name, uid)
        profile_ref(db, uid).set({})
        if draft:
            db.collection('users').document(uid).collection('projects').document(draft[0]).set({})
        raise


@cloud_operation
def first_login(email, password, uid):
    _, profile, _ = refs(email)
    row = profile.get(timeout=8).to_dict() or {}
    if not row.get('verifier') or row.get('uid') != uid:
        return False
    try:
        hasher.verify(row['verifier'], password)
    except VerificationError:
        return False
    try:
        auth.create_user(uid=row['uid'], email=email, email_verified=False,
                         display_name=row['username'], password=password, app=app)
    except (auth.EmailAlreadyExistsError, auth.UidAlreadyExistsError):
        if auth.get_user_by_email(email, app=app).uid != row['uid']:
            return False
    # Replace the entire temporary record. Firebase now handles the password.
    profile.set({'uid': row['uid']})
    return True


@cloud_operation
def login_address(username, password):
    """Resolve a name privately. Never disclose an address before verifying its password."""
    uid = username_owner(username, login=True)
    if not uid:
        return None
    try:
        user = auth.get_user(uid, app=app)
    except auth.UserNotFoundError:
        address = child_identifier(uid)
        return address if first_login(address, password, uid) else None
    if user.disabled or not user.email:
        return None
    # Use the same public Firebase web API key as the browser.
    config = Path(__file__).with_name('firebase-config.js').read_text(encoding='utf-8')
    key = re.search(r"""\bapiKey\s*:\s*["']([^"']+)["']""", config)
    if not key:
        raise HTTPException(503, 'Cloud accounts are not connected yet.')
    response = requests.post(
        'https://identitytoolkit.googleapis.com/v1/accounts:signInWithPassword',
        params={'key': key[1]}, timeout=10, allow_redirects=False,
        json={'email': user.email, 'password': password, 'returnSecureToken': True})
    result = response.json()
    if response.status_code == 200:
        return user.email if result.get('localId') == uid and result.get('idToken') else None
    reason = result.get('error', {}).get('message', '')
    if reason in ('INVALID_LOGIN_CREDENTIALS', 'INVALID_PASSWORD', 'EMAIL_NOT_FOUND', 'USER_DISABLED'):
        return None
    if response.status_code == 429 or reason.startswith('TOO_MANY_ATTEMPTS'):
        raise HTTPException(429, 'Too many attempts. Please try again later.')
    raise HTTPException(503, 'Could not reach the account service. Please try again.')


@cloud_operation
def approved(token):
    claims = auth.verify_id_token(token, app=app)
    _, profile, _ = refs(claims.get('email', ''))
    return (profile.get(timeout=8).to_dict() or {}).get('uid') == claims['uid']


def reserve_existing():
    users = [u for u in auth.list_users(app=app).iterate_all()
             if u.display_name and NAME.fullmatch(u.display_name)]
    if len({u.display_name.lower() for u in users}) != len(users):
        raise RuntimeError('Resolve duplicate account names before importing.')
    for user in users:
        reserve(user.email or '', user.display_name, user.uid, existing=True)
    print('Existing names reserved:', len(users))


if __name__ == '__main__':
    reserve_existing()

def creator_ref(db, uid):
    return db.collection('creatorNames').document(hashlib.sha256(uid.encode()).hexdigest())


def verified_handle(db, user, tx):
    """Use the private reservation, never an unverified client profile name."""
    ref = creator_ref(db, user.uid)
    saved = ref.get(transaction=tx).to_dict() or {}
    handle = saved.get('username') or user.display_name
    if not NAME.fullmatch(handle or ''):
        raise HTTPException(409, 'Choose a username in Account settings first.')
    current = db.collection('usernames').document(handle.lower())
    row = current.get(transaction=tx).to_dict() or {}
    if row.get('uid') != user.uid or row.get('retired'):
        raise HTTPException(409, 'Could not verify your current username.')
    return handle, current


@firestore.transactional
def rename_handle(tx, db, user, requested):
    if not NAME.fullmatch(requested):
        raise HTTPException(400, 'Use 3 to 20 letters, numbers or underscores.')
    old, current = verified_handle(db, user, tx)
    target = db.collection('usernames').document(requested.lower())
    row = target.get(transaction=tx).to_dict() or {}
    if row and row.get('uid') != user.uid:
        raise HTTPException(409, TAKEN)
    if old.lower() != requested.lower():
        # Retire the login without letting another person take its identity.
        tx.set(current, dict(uid=user.uid, username=old, retired=True))
    tx.set(target, dict(uid=user.uid, username=requested))
    tx.set(creator_ref(db, user.uid), dict(username=requested))
