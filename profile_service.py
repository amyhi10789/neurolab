"""Private account details and short-lived links for the single-process local server."""
from datetime import date
from hashlib import sha256
from html import escape
import logging
import secrets
from threading import RLock
import time

from fastapi import HTTPException
from firebase_admin import auth, firestore
from pydantic import BaseModel, SecretStr

import signup_registry as registry


class Details(BaseModel):
    firstName: str
    lastName: str
    birthday: str

    def cleaned(self):
        age(self.birthday)
        names = [self.firstName.strip(), self.lastName.strip()]
        if not all(1 <= len(value) <= 60 for value in names):
            raise HTTPException(400, 'Enter your first and last name.')
        return dict(firstName=names[0], lastName=names[1], birthday=self.birthday)


def age(birthday, today=None):
    today = today or date.today()
    try:
        born = date.fromisoformat(birthday)
    except ValueError:
        raise HTTPException(400, 'Enter a valid birthday.') from None
    years = today.year - born.year - ((today.month, today.day) < (born.month, born.day))
    if born.isoformat() != birthday or not 0 <= years <= 125:
        raise HTTPException(400, 'Enter a valid birthday.')
    return years


class Session(BaseModel):
    token: SecretStr


class Rename(Session):
    username: str


@registry.cloud_operation
def rename(data):
    user = current_user(data, recent=True)
    db = database()
    handle = data.username.strip()
    registry.rename_handle(db.transaction(), db, user, handle)
    # Login, attribution and settings use the transactional registry, even
    # if refreshing the Firebase display name has to be retried later.
    try:
        auth.update_user(user.uid, display_name=handle, app=registry.app)
    except (registry.FirebaseError, registry.GoogleAuthError, OSError):
        logging.warning('Could not synchronize Firebase display name')
    return {'username': handle}


class Edit(Details, Session):
    email: str = ''


class Recovery(BaseModel):
    email: str


class Action(BaseModel):
    token: SecretStr
    action: str
    password: SecretStr = SecretStr('')


def current_user(session, recent=False):
    try:
        claims = auth.verify_id_token(session.token.get_secret_value(), app=registry.app, check_revoked=True)
    except (ValueError, auth.InvalidIdTokenError, auth.UserDisabledError):
        raise HTTPException(401, 'Please log in again.') from None
    if recent and time.time() - claims.get('auth_time', 0) > 300:
        raise HTTPException(401, 'Confirm your password to save these changes.')
    return auth.get_user(claims['uid'], app=registry.app)


def database():
    return firestore.client(registry.app)


def read(ref):
    return ref.get(timeout=8).to_dict() or {}


def details_for(uid):
    return read(registry.profile_ref(database(), uid))


def family_account(user, details):
    return bool(details.get('guardian')) or user.email == registry.child_identifier(user.uid)


def describe(user, details):
    family = family_account(user, details)
    birthday = details.get('birthday', '')
    return dict(firstName=details.get('firstName', ''), lastName=details.get('lastName', ''),
                birthday=birthday, family=family, email='' if family else user.email,
                missingGuardian=family and not details.get('guardian'),
                ready=bool(family and birthday and age(birthday) >= 13))


@registry.cloud_operation
def get_profile(session):
    user = current_user(session)
    details = details_for(user.uid)
    profile = describe(user, details)
    creator = registry.creator_ref(database(), user.uid).get(timeout=8).to_dict() or {}
    profile['username'] = creator.get('username') or user.display_name
    guardian = details.get('guardian')
    with link_lock:
        for item in links.values():
            if item['uid'] != user.uid or item['expires'] <= time.monotonic():
                continue
            if item['action'] == 'guardian' and profile['missingGuardian'] and item.get('sent'):
                guardian = item['guardian']
                profile.update(item['details'], guardianPending=True)
            elif item['action'] == 'email' and item.get('sent'):
                profile['pendingEmail'] = item['email']
            elif item['action'] == 'birthday' and item.get('sent'):
                profile['pendingBirthday'] = item['birthday']
    if guardian:
        local, _, domain = guardian.partition('@')
        profile['guardianHint'] = local[:1] + '***@' + domain
    return profile


# Only the emailed fragment contains the raw token. Looking at the page can't use it.
links = {}
link_lock = RLock()
EXPIRED = 'This link has expired or was already used. Request a new link.'


def digest(token):
    return sha256(token.encode()).hexdigest()


def issue(origin, action, uid, *, sending=False, **data):
    token = secrets.token_urlsafe(32)
    with link_lock:
        now = time.monotonic()
        for key, item in list(links.items()):
            if item['expires'] <= now or (not sending and item['uid'] == uid and item['action'] == action):
                links.pop(key)
        links[digest(token)] = dict(action=action, uid=uid, expires=now + 1800, sending=sending, **data)
    return f'{origin}/?account={action}#{token}'


def send_action(send_mail, address, subject, body, url):
    key = digest(url.split('#')[-1])
    try:
        send_mail(address, subject, f'{body}\n\n{url}\n\nThis private link expires in 30 minutes. '
                  'If you did not request this change, ignore this message.')
    except Exception:
        with link_lock:
            links.pop(key, None)
        raise
    with link_lock:
        if key in links:
            links[key]['sent'] = True


def check_personal_email(address, details):
    guardian = details.get('guardian')
    if guardian and address.strip().casefold() == guardian.strip().casefold():
        raise HTTPException(400, 'Use your own email address. It must be different from your parent or guardian’s email.')


@registry.cloud_operation
def edit_profile(data, origin, send_mail, validate_address, limit_delivery):
    user = current_user(data, recent=True)
    uid = user.uid
    previous = details_for(uid)
    status = describe(user, previous)
    changes = data.cleaned()
    birthday = changes['birthday']
    dest = data.email.strip()
    note = 'Changes saved.'
    if status['missingGuardian']:
        # Older child accounts were created before recovery details were retained.
        validate_address(dest)
        limit_delivery(dest)
        url = issue(origin, 'guardian', uid, guardian=dest, details=changes)
        send_action(send_mail, dest, 'Confirm guardian recovery for NeuroLab',
                    f'Confirm you are the guardian of @{user.display_name}. You will receive password '
                    f'resets for this account. Please check the birthday ({birthday}) before approving.', url)
        return {'message': 'Ask your guardian to confirm the recovery email and birthday.'}
    if not status['family'] and age(birthday) < 13:
        raise HTTPException(400, 'This birthday requires a parent. Contact NeuroLab to correct it.')
    if status['family'] and birthday != previous.get('birthday'):
        if dest:
            raise HTTPException(400, 'Save the birthday correction before changing your email.')
        guardian = previous['guardian']
        limit_delivery(guardian)
        url = issue(origin, 'birthday', uid, guardian=guardian, birthday=birthday,
                    original=previous.get('birthday'))
        send_action(send_mail, guardian, 'Review a birthday change on NeuroLab',
                    f'@{user.display_name} wants to change their birthday to {birthday}. At 13 they can '
                    'switch to their own email for recovery. Approve only if this date is correct.', url)
        changes.pop('birthday')
        note = 'Names saved. Your guardian needs to approve the birthday change by email.'
    elif dest and dest.casefold() != (user.email or '').casefold():
        if status['family'] and not status['ready']:
            raise HTTPException(403, 'You can add a personal email when you turn 13.')
        validate_address(dest)
        check_personal_email(dest, previous)
        limit_delivery(dest)
        url = issue(origin, 'email', uid, original=user.email, email=dest)
        send_action(send_mail, dest, 'Verify your NeuroLab email',
                    f'Confirm this email for @{user.display_name} to receive password resets and account updates.', url)
        note = 'Check your new inbox. Your email changes only after you confirm it.'
    if birthday == previous.get('birthday'):
        changes.pop('birthday', None)
    registry.profile_ref(database(), uid).set(changes, merge=True)
    return {'message': note}


def recovery_matches(uid, address):
    details = details_for(uid)
    guardian = details.get('guardian')
    if guardian:
        if guardian.casefold() != address.casefold():
            return None
        try:
            user = auth.get_user(uid, app=registry.app)
        except auth.UserNotFoundError:
            _, pending, _ = registry.refs(registry.child_identifier(uid))
            row = read(pending)
            if row.get('uid') == uid and row.get('verifier'):
                return row['username']
            return None
    else:
        try:
            user = auth.get_user(uid, app=registry.app)
        except auth.UserNotFoundError:
            return None
        if not user.email or user.email.casefold() != address.casefold() or family_account(user, details):
            return None
    if user.disabled:
        return None
    return user.display_name if registry.NAME.fullmatch(user.display_name or '') else 'NeuroLab account'


def deliver_resets(address, origin, send_mail):
    # The public response is the same regardless of which accounts exist.
    pending = set()
    try:
        accounts = set(read(registry.guardian_ref(database(), address)).get('children', []))
        try:
            accounts.add(auth.get_user_by_email(address, app=registry.app).uid)
        except auth.UserNotFoundError:
            pass
        choices, buttons = [], []
        for uid in sorted(accounts):
            name = recovery_matches(uid, address)
            if name:
                url = issue(origin, 'reset', uid, sending=True, address=address)
                pending.add(digest(url.split('#')[-1]))
                choices.append(f'Reset password for @{name}\n{url}')
                buttons.append(
                    f'<p><a href="{escape(url)}" style="display:inline-block;padding:14px 20px;'
                    'background:#7052a6;color:white;border-radius:12px;font-weight:bold;'
                    f'text-decoration:none">Reset password for @{escape(name)}</a></p>')
        if choices:
            intro = 'Open the link for your username to choose a new password.'
            note = 'Use the link within 30 minutes. Never share it. If you did not request a reset, ignore this message.'
            send_mail(address, 'Reset your NeuroLab password',
                      intro + '\n\n' + '\n\n'.join(choices) + '\n\n' + note,
                      html_body='<div style="font:16px/1.5 Arial,sans-serif;color:#382f47">'
                      f'<h2>Reset your NeuroLab password</h2><p>{intro}</p>'
                      + ''.join(buttons) + f'<p>{note}</p></div>')
            # Only replace the previous link once the provider accepts its replacement.
            # A password change during delivery removes pending links too.
            with link_lock:
                for key in pending:
                    item = links.get(key)
                    if not item:
                        continue
                    for other, entry in list(links.items()):
                        if entry['uid'] == item['uid'] and entry['action'] == 'reset' and not entry['sending']:
                            links.pop(other)
                    item['sending'] = False
    except Exception as error:
        with link_lock:
            for key in pending:
                links.pop(key, None)
        logging.getLogger('uvicorn.error').error('Password reset delivery failed: %s', type(error).__name__)
        raise HTTPException(503, 'We couldn’t send a reset email. Wait a minute and try again.') from None


@firestore.transactional
def reset_before_login(tx, ref, uid, verifier):
    row = ref.get(transaction=tx).to_dict() or {}
    if row.get('uid') != uid or not row.get('verifier'):
        raise HTTPException(410, EXPIRED)
    tx.update(ref, {'verifier': verifier})


def update_password(item, password):
    uid = item['uid']
    if not recovery_matches(uid, item['address']):
        raise HTTPException(410, EXPIRED)
    try:
        auth.update_user(uid, password=password, app=registry.app)
    except auth.UserNotFoundError:
        db, pending, _ = registry.refs(registry.child_identifier(uid))
        reset_before_login(db.transaction(), pending, uid, registry.hasher.hash(password))


def update_contact(item):
    db = database()
    uid = item['uid']
    user = auth.get_user(uid, app=registry.app)
    previous = details_for(uid)
    status = describe(user, previous)
    if user.disabled:
        raise HTTPException(410, EXPIRED)
    if item['action'] == 'guardian':
        if not status['missingGuardian']:
            raise HTTPException(410, EXPIRED)
        batch = db.batch()
        registry.write_details(batch, db, uid, dict(**item['details'], guardian=item['guardian']))
        batch.commit()
    elif item['action'] == 'birthday':
        if previous.get('guardian') != item['guardian'] or previous.get('birthday') != item['original']:
            raise HTTPException(410, EXPIRED)
        registry.profile_ref(db, uid).update({'birthday': item['birthday']})
    elif item['action'] == 'email':
        if user.email not in (item['original'], item['email']) or (status['family'] and not status['ready']):
            raise HTTPException(410, EXPIRED)
        check_personal_email(item['email'], previous)
        auth.update_user(uid, email=item['email'], email_verified=True, app=registry.app)
        if previous.get('guardian'):
            batch = db.batch()
            batch.update(registry.profile_ref(db, uid), {'guardian': firestore.DELETE_FIELD})
            batch.set(registry.guardian_ref(db, previous['guardian']),
                      {'children': firestore.ArrayRemove([uid])}, merge=True)
            batch.commit()


@registry.cloud_operation
def complete(data):
    key = digest(data.token.get_secret_value())
    password = data.password.get_secret_value()
    if data.action == 'reset' and not 12 <= len(password) <= 128:
        raise HTTPException(400, 'Use a password with 12 to 128 characters.')
    with link_lock:
        item = links.get(key)
        if not item or item.get('sending') or item['expires'] <= time.monotonic() or item['action'] != data.action:
            raise HTTPException(410, EXPIRED)
        if data.action == 'reset':
            update_password(item, password)
        else:
            update_contact(item)
        # Cancel older authorizations when login or recovery information changes.
        for other, entry in list(links.items()):
            if entry['uid'] == item['uid']:
                links.pop(other)
    return {'done': True}
