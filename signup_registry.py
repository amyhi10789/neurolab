"""Private Firebase username reservations and first login after approval."""
import hashlib
import logging
import os
from pathlib import Path
import re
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


if os.environ.get('LOCALAPPDATA'):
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
            logging.getLogger('uvicorn.error').error('Account service failed: %r', error)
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
def available(email, username):
    db, profile, name = refs(email, username)
    for doc in db.get_all([profile, name], timeout=8):
        data = doc.to_dict() or {}
        if doc.reference.path == profile.path and data.get('verifier'):
            raise HTTPException(409, REGISTERED)
        if doc.reference.path == name.path and data.get('uid'):
            raise HTTPException(409, TAKEN)


@firestore.transactional
def _reserve(tx, name, profile, uid, username, verifier):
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


@cloud_operation
def reserve(email, username, uid, verifier=None, existing=False):
    db, profile, name = refs(email, username)
    _reserve(db.transaction(), name, None if existing else profile, uid, username, verifier)


@firestore.transactional
def _release(tx, name, uid):
    if (name.get(transaction=tx).to_dict() or {}).get('uid') == uid:
        tx.set(name, {'uid': None})


@cloud_operation
def register(email, username, password):
    uid = uuid.uuid4().hex
    reserve(email, username, uid)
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
        raise


@cloud_operation
def first_login(email, password):
    _, profile, _ = refs(email)
    row = profile.get(timeout=8).to_dict() or {}
    if not row.get('verifier'):
        return False
    try:
        hasher.verify(row['verifier'], password)
    except VerificationError:
        return False
    try:
        auth.create_user(uid=row['uid'], email=email, email_verified=True,
                         display_name=row['username'], password=password, app=app)
    except (auth.EmailAlreadyExistsError, auth.UidAlreadyExistsError):
        if auth.get_user_by_email(email, app=app).uid != row['uid']:
            return False
    # Replace the entire temporary record. Firebase now handles the password.
    profile.set({'uid': row['uid']})
    return True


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