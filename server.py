"""NeuroLab backend:  uvicorn server:app --reload --port 8000"""
import json
import logging
import os
import re
import smtplib
import ssl
import threading
import types
import time
from email.message import EmailMessage
from threading import RLock
import secrets
from fastapi import Request
import uuid
from collections import OrderedDict
from pathlib import Path
from typing import Literal, Optional

import requests

if os.environ.get('RENDER'):
    # Set before importing NumPy or PyTorch, including during live shape checks.
    for key in ('OMP_NUM_THREADS', 'MKL_NUM_THREADS', 'OPENBLAS_NUM_THREADS'):
        os.environ[key] = '1'

import signup_registry as registry
import profile_service as profiles
from argon2.exceptions import VerificationError
from firebase_admin import auth
from firebase_admin.exceptions import FirebaseError
from google.auth.exceptions import GoogleAuthError
from fastapi import FastAPI, HTTPException
from fastapi.middleware.cors import CORSMiddleware
from fastapi.responses import FileResponse, StreamingResponse
from starlette.concurrency import run_in_threadpool
from fastapi.staticfiles import StaticFiles
from pydantic import BaseModel, SecretStr, StrictInt

import chat
import community

app = FastAPI(title='NeuroLab')
app.include_router(community.router)
app.include_router(chat.router)   # POST /chat, the study helper
lookup_app = registry.app
PAGES_ORIGIN = 'https://amyhi10789.github.io'
RENDER_ORIGIN = 'https://neurolab-q5z3.onrender.com'
app.add_middleware(CORSMiddleware,
                   allow_origins=[PAGES_ORIGIN, 'http://localhost:4173', 'http://127.0.0.1:4173'],
                   allow_methods=['POST'], allow_headers=['Content-Type'])

RUNS = OrderedDict()  # run_id -> trained model, newest last
MAX_RUNS = 20
STOPS = {}            # train_id -> Event that the Stop button sets
TRAIN_ID = re.compile(r'[A-Za-z0-9_-]{8,64}')


class Layer(BaseModel):
    type: str
    params: dict = {}


class TrainingSettings(BaseModel):
    learning_rate: float = 0.001
    epochs: int = 20
    optimizer: str = 'Adam'
    batch_size: StrictInt = 32   # same as DEFAULT_BATCH_SIZE in trainer.py


class TrainRequest(BaseModel):
    task: str
    dataset: str
    model: list[Layer]
    training: TrainingSettings = TrainingSettings()
    train_id: Optional[str] = None   # lets the browser stop this run
    mode: Literal['simple', 'advanced'] = 'advanced'   # Simple caps the model at 10,000 parameters


def line(payload):
    return json.dumps(payload) + '\n'


# PyTorch is big (it needs a few hundred MB of memory), and students normally train in their own browser
# now, so it is only loaded if this server is ever asked to train, check or test a model itself.
_ml = None
_ml_lock = threading.Lock()


def ml():
    global _ml
    with _ml_lock:
        if _ml is None:
            import torch
            import builder
            import datasets
            import trainer
            if os.environ.get('RENDER'):
                torch.set_num_threads(1)
            _ml = types.SimpleNamespace(torch=torch, builder=builder, datasets=datasets, trainer=trainer)
        return _ml


_prepare_lock = threading.Lock()
_prepared = False


def prepare_training():
    global _prepared
    with _prepare_lock:
        if not _prepared:
            m = ml()
            # Optimizers load additional modules on first construction. Use a
            # single zero tensor so this doesn't train or change the random seed.
            m.trainer.OPTIMIZERS['Adam']([m.torch.zeros(1, requires_grad=True)])
            _prepared = True


@app.post('/prepare')
def prepare_workspace():
    if os.environ.get('RENDER'):
        prepare_training()
    return {'ready': True}


@app.post('/train')
def train(request: TrainRequest):
    """Streams newline-delimited JSON: one {"type":"epoch"} per epoch, then {"type":"done"}."""
    spec = request.model_dump()
    stop = threading.Event()
    token = request.train_id if request.train_id and TRAIN_ID.fullmatch(request.train_id) else None
    if token:
        STOPS[token] = stop

    def training_events():
        # Import on the worker after sending the first status to the browser.
        if os.environ.get('RENDER'):
            prepare_training()
        import trainer
        from builder import ModelError
        try:
            yield from trainer.train(spec, stop=stop)
        except (ModelError, ValueError, FileNotFoundError) as error:
            yield {'type': 'error', 'message': str(error)}

    async def stream():
        # The training loop runs in a worker thread, one event at a time. If the browser goes away
        # (tab closed, blocks edited), this generator is cancelled and the finally block stops the loop.
        m = None
        try:
            yield line({'type': 'starting'})
            m = await run_in_threadpool(ml)          # loads PyTorch the first time only
            events = m.trainer.train(spec, stop=stop)
            while True:
                event = await run_in_threadpool(next, events, None)
                if event is None:
                    break
                if event['type'] == 'done':
                    run_id = uuid.uuid4().hex
                    RUNS[run_id] = event.pop('_trained')
                    while len(RUNS) > MAX_RUNS:
                        RUNS.popitem(last=False)
                    event['run_id'] = run_id
                yield line(event)
        except Exception as error:
            # Mistakes a student can fix are shown as they are; anything else (a dataset download
            # failing, etc.) is wrapped.
            known = m is not None and isinstance(error, (m.builder.ModelError, ValueError, FileNotFoundError))
            yield line({'type': 'error', 'message': str(error) if known else f'Training failed: {error}'})
        finally:
            stop.set()
            STOPS.pop(token, None)

    return StreamingResponse(stream(), media_type='application/x-ndjson')


class StopRequest(BaseModel):
    train_id: str


@app.post('/stop')
def stop_training(request: StopRequest):
    """Ask a running training job to finish early. The model trained so far is kept."""
    event = STOPS.pop(request.train_id, None)
    if event:
        event.set()
    return {'stopping': bool(event)}


@app.post('/validate')
def validate(request: TrainRequest):
    """Shape check only: builds the model and pushes a dummy batch through it. No data, no training."""
    m = ml()
    shape = m.datasets.SHAPES.get(request.dataset)
    if shape is None:
        return {'ok': False, 'message': f'Unknown dataset "{request.dataset}".'}
    try:
        m.trainer.validate_training(request.training.model_dump(), request.task)
        model, _ = m.builder.split_final_softmax(m.builder.build_model([l.model_dump() for l in request.model]))
        m.builder.check_shapes(model, shape, m.datasets.CLASSES.get(request.dataset, 1))
    except (m.builder.ModelError, ValueError) as error:
        return {'ok': False, 'message': str(error)}
    parameters = m.builder.count_parameters(model)
    try:
        m.builder.check_size(model, request.mode)
    except m.builder.ModelError as error:
        return {'ok': False, 'message': str(error), 'parameters': parameters}
    return {'ok': True, 'input_shape': list(shape), 'parameters': parameters}


class PredictRequest(BaseModel):
    run_id: str
    values: Optional[list[float]] = None   # tabular: raw feature values
    sample: Optional[int] = None           # images: index into the test set


@app.post('/predict')
def predict(request: PredictRequest):
    run = RUNS.get(request.run_id)
    if not run:
        raise HTTPException(404, 'That trained model is no longer available. Train again.')
    m = ml()
    torch, datasets = m.torch, m.datasets
    model = run['model']
    model.eval()
    with torch.no_grad():
        if request.sample is not None:
            x = run['test_x'][request.sample % len(run['test_x'])][None]
        else:
            info = run['info']
            if request.values is None or len(request.values) != len(info['mean']):
                raise HTTPException(422, f'Expected {len(info["mean"])} values.')
            x = datasets.standardize(request.values, info)[None]
        out = model(x)
    if run['classification']:
        probs = torch.softmax(out, 1)[0]
        return {'class': int(probs.argmax()), 'probabilities': probs.tolist()}
    value = float(out[0, 0]) * run['info'].get('y_std', 1) + run['info'].get('y_mean', 0)
    return {'value': value}

# Single-process development mail service. No addresses or codes in URLs/logs.
MAIL_KEYS = ('NEUROLAB_SMTP_HOST', 'NEUROLAB_SMTP_USER', 'NEUROLAB_SMTP_PASSWORD',
             'NEUROLAB_MAIL_FROM')
mail_lock = RLock()
confirmations = {}
deliveries = []
attempts = []


def mail_configured():
    return bool(os.environ.get('NEUROLAB_MAIL_FROM') and (
        os.environ.get('BREVO_API_KEY') or all(os.environ.get(key) for key in MAIL_KEYS)))


def send_mail(address, subject, body, *, html_body=None):
    if not mail_configured():
        raise HTTPException(503, 'Email delivery is not set up yet.')
    if os.environ.get('BREVO_API_KEY'):
        try:
            response = requests.post(
                'https://api.brevo.com/v3/smtp/email',
                headers={'api-key': os.environ['BREVO_API_KEY']},
                json={'sender': {'email': os.environ['NEUROLAB_MAIL_FROM'], 'name': 'NeuroLab'},
                      'to': [{'email': address}], 'subject': subject, 'textContent': body,
                      **({'htmlContent': html_body} if html_body else {})},
                timeout=12, allow_redirects=False)
            if response.status_code == 201:
                return
        except requests.RequestException:
            pass
        raise HTTPException(503, 'Email delivery failed. Please try again later.')
    host, user, password, sender = (os.environ[key] for key in MAIL_KEYS)
    try:
        message = EmailMessage()
        message['From'] = sender
        message['To'] = address
        message['Subject'] = subject
        message.set_content(body)
        if html_body:
            message.add_alternative(html_body, subtype='html')
        with smtplib.SMTP_SSL(host, 465, timeout=12, context=ssl.create_default_context()) as mail:
            mail.login(user, password)
            mail.send_message(message)
    except (OSError, ValueError, smtplib.SMTPException):
        raise HTTPException(503, 'Email delivery failed. Please try again later.') from None


def validate_address(address):
    if (len(address) > 254 or address.lower().endswith('.invalid') or
            not re.fullmatch(r"[A-Za-z0-9_.+%'-]+@[A-Za-z0-9.-]+[.][A-Za-z]{2,63}", address)):
        raise HTTPException(400, 'Enter a valid email address.')


def limit_attempts(request):
    now = time.monotonic()
    source = request.client.host if request.client else 'local'
    with mail_lock:
        attempts[:] = [item for item in attempts if now - item[0] < 600]
        if len(attempts) >= 60 or sum(ip == source for _, ip in attempts) >= 10:
            raise HTTPException(429, 'Too many requests. Try again in 10 minutes.')
        attempts.append((now, source))


def limit_delivery(address):
    now = time.monotonic()
    with mail_lock:
        deliveries[:] = [item for item in deliveries if now - item[0] < 60]
        if any(dest == address.casefold() for _, dest in deliveries):
            raise HTTPException(429, 'Wait a minute before requesting another email.')
        deliveries.append((now, address.casefold()))


class UsernameRequest(BaseModel):
    username: str


class Login(UsernameRequest):
    password: SecretStr


class Signup(Login, profiles.Details):
    email: str


class EmailSignup(Signup):
    requestId: Optional[uuid.UUID] = None
    draft: Optional[str] = None

    def project(self):
        if self.draft is None:
            return None
        if len(self.draft.encode('utf-8')) > 900000:
            raise HTTPException(400, 'This project is too large to save. Remove some blocks and try again.')
        try:
            project = json.loads(self.draft)
            if (isinstance(project, dict) and isinstance(project.get('id'), str)
                    and TRAIN_ID.fullmatch(project['id']) and isinstance(project.get('stacks'), list)
                    and project.get('task') in ('classification', 'regression', 'image')):
                return project['id'], self.draft
        except (ValueError, RecursionError):
            pass
        raise HTTPException(400, 'Could not read your project. Return to the workspace and try again.')


class Confirmation(BaseModel):
    token: str
    password: SecretStr


def validate_credentials(data):
    if not registry.NAME.fullmatch(data.username):
        raise HTTPException(400, 'Choose 3 to 20 letters, numbers or underscores.')
    if not 12 <= len(data.password.get_secret_value()) <= 128:
        raise HTTPException(400, 'Use a password with 12 to 128 characters.')


def check_pending(username, email=None):
    with mail_lock:
        prune_permissions()
        prune_confirmations()
        for item in permissions.values():
            if item['username'].lower() == username.lower():
                raise HTTPException(409, registry.TAKEN)
        for item in confirmations.values():
            if (item['username'].lower() == username.lower() and
                    (email is None or item['email'].casefold() != email.casefold())):
                raise HTTPException(409, registry.TAKEN)


@app.post('/signup/username')
def username_available(data: UsernameRequest, request: Request):
    limit_attempts(request)
    if registry.username_owner(data.username):
        raise HTTPException(409, registry.TAKEN)
    check_pending(data.username)
    return {'available': True}


def check_email_available(address):
    try:
        auth.get_user_by_email(address, app=lookup_app)
    except auth.UserNotFoundError:
        return
    except (FirebaseError, GoogleAuthError, OSError, ValueError) as error:
        logging.getLogger('uvicorn.error').error('Email lookup failed: %s', type(error).__name__)
        raise HTTPException(503, 'Could not check this email. Please try again later.') from None
    raise HTTPException(409, 'This email is already registered. Try logging in.')


def prepare_delivery(data, request):
    data.email = data.email.strip()
    validate_address(data.email)
    limit_attempts(request)
    check_email_available(data.email)
    registry.available(data.email, data.username)
    check_pending(data.username, data.email)
    limit_delivery(data.email)


LINK_LIFETIME = 24 * 60 * 60
permissions = {}


def site_origin(request):
    # Do not build links from a caller-controlled Host or forwarded header.
    origin = os.environ.get('NEUROLAB_PUBLIC_URL', '').rstrip('/')
    if os.environ.get('RENDER') or os.environ.get('RENDER_EXTERNAL_URL') or origin == RENDER_ORIGIN:
        if request.headers.get('origin') == PAGES_ORIGIN:
            return PAGES_ORIGIN + '/neurolab'
        origin = origin or os.environ.get('RENDER_EXTERNAL_URL', '').rstrip('/') or RENDER_ORIGIN
    if origin:
        if not re.fullmatch(r'https://[a-zA-Z0-9.-]+(?::[0-9]{1,5})?', origin):
            raise HTTPException(503, 'Check the NeuroLab public URL.')
        return origin
    port = (request.scope.get('server') or (None, 8000))[1] or 8000
    return f'http://localhost:{port}'


def prune_confirmations():
    for key, item in list(confirmations.items()):
        if time.monotonic() >= item['expires']:
            del confirmations[key]


@app.post('/signup/send-link')
def send_confirmation(data: EmailSignup, request: Request):
    details = data.cleaned()
    if profiles.age(data.birthday) < 13:
        raise HTTPException(400, 'Check your birthday. Children under 13 need parent permission.')
    validate_credentials(data)
    draft = data.project()
    if data.requestId:
        with mail_lock:
            prune_confirmations()
            for item in confirmations.values():
                if (item.get('requestId') == data.requestId and item['username'] == data.username
                        and item['email'] == data.email.strip()):
                    return {'sent': True}
    origin = site_origin(request)
    prepare_delivery(data, request)
    token = secrets.token_urlsafe(32)
    verifier = registry.hasher.hash(data.password.get_secret_value())
    send_mail(data.email, 'Confirm your NeuroLab account',
              'Open this link and enter the password you chose to confirm your account and log in.\n\n'
              f'{origin}/?confirm=1#{token}\n\n'
              'This link expires in 24 hours. If you did not request an account, ignore this email.')
    with mail_lock:
        prune_confirmations()
        for key, item in list(confirmations.items()):
            if item['email'].casefold() == data.email.casefold():
                del confirmations[key]
        confirmations[token] = dict(email=data.email, username=data.username, verifier=verifier, details=details,
                                    draft=draft, requestId=data.requestId,
                                    expires=time.monotonic()+LINK_LIFETIME, tries=5)
    return {'sent': True}


@app.post('/signup/confirm')
def confirm_account(data: Confirmation, request: Request):
    limit_attempts(request)
    with mail_lock:
        prune_confirmations()
        record = confirmations.get(data.token)
        if not record:
            raise HTTPException(410, 'This link expired or was already used. Log in or sign up again.')
        if record.get('busy'):
            raise HTTPException(409, 'This link is already being confirmed.')
        record['busy'] = True
    try:
        password = data.password.get_secret_value()
        try:
            registry.hasher.verify(record['verifier'], password)
        except VerificationError:
            with mail_lock:
                record['tries'] -= 1
                if not record['tries']:
                    confirmations.pop(data.token, None)
                    raise HTTPException(410, 'Too many tries. Sign up again for a new link.') from None
            raise HTTPException(400, 'Enter the password you chose when you signed up.') from None
        check_pending(record['username'], record['email'])
        extra = {'draft': record['draft']} if record.get('draft') else {}
        registry.register(record['email'], record['username'], password, record['details'], **extra)
        with mail_lock:
            confirmations.pop(data.token, None)
        return {'email': record['email']}
    finally:
        with mail_lock:
            record.pop('busy', None)


def prune_permissions():
    now = time.monotonic()
    for key, item in list(permissions.items()):
        if item['expires'] <= now and not item.get('sending'):
            del permissions[key]


@app.post('/signup/parent-request')
def request_permission(data: Signup, request: Request):
    validate_credentials(data)
    details = data.cleaned()
    if profiles.age(data.birthday) >= 13:
        raise HTTPException(400, 'Use your own email to confirm your account.')
    guardian = data.email.strip()
    validate_address(guardian)
    origin = site_origin(request)
    limit_attempts(request)
    if registry.username_owner(data.username):
        raise HTTPException(409, registry.TAKEN)
    token = secrets.token_urlsafe(32)
    verifier = registry.hasher.hash(data.password.get_secret_value())
    with mail_lock:
        check_pending(data.username)
        limit_delivery(guardian)
        permissions[token] = dict(guardian=guardian, uid=uuid.uuid4().hex, username=data.username, details=details,
                                  verifier=verifier, sending=True, expires=time.monotonic()+LINK_LIFETIME)
    try:
        send_mail(guardian, 'Review a NeuroLab account request', f"""A child asked for your permission to join NeuroLab, a tool for learning to build and test models.

Review the request on NeuroLab and choose Approve account or Decline.
{origin}/?parent=1#{token}

This private link expires in 24 hours. Opening it does not grant permission.
If you do not recognize this request, decline or ignore it.

NeuroLab saves the child's name, birthday, username and your recovery email privately in Firestore after approval. Your inbox receives password resets and birthday corrections. At 13, your child can verify their own email to take over recovery. No child email is needed now. Firebase manages sign-in. Gmail delivers these messages. The child can keep building as a guest without an account.

Reply to this email to ask questions, review or delete information, or withdraw permission.""")
    except HTTPException:
        with mail_lock:
            permissions.pop(token, None)
        raise
    with mail_lock:
        permissions[token]['sending'] = False
    return {'sent': True}


class PermissionLink(BaseModel):
    token: str


class Decision(PermissionLink):
    decision: Literal['approve', 'decline']


def get_permission(token):
    prune_permissions()
    item = permissions.get(token)
    if not item:
        raise HTTPException(410, 'This link has expired or was already used. Ask your child to start again if needed.')
    if item.get('sending'):
        raise HTTPException(409, 'This request is already being processed.')
    return item


@app.post('/signup/review')
def review_permission(data: PermissionLink):
    with mail_lock:
        item = get_permission(data.token)
        return {'account': '@' + item['username']}


@app.post('/signup/decision')
def decide_permission(data: Decision, request: Request):
    with mail_lock:
        item = get_permission(data.token)
        if data.decision == 'decline':
            if item.get('approved'):
                raise HTTPException(409, 'Already approved. Reply to the parent email to withdraw permission.')
            del permissions[data.token]
            return {'approved': False}
        item['sending'] = True
    try:
        limit_attempts(request)
        if not item.get('approved'):
            registry.reserve(registry.child_identifier(item['uid']), item['username'], item['uid'], item['verifier'],
                             details=dict(**item['details'], guardian=item['guardian']))
            item['approved'] = True
            del item['verifier']
        send_mail(item['guardian'], 'NeuroLab permission confirmation',
                  'You approved a child account for private projects on NeuroLab. '
                  'Your child can now log in with their chosen username and password. '
                  'Reply to this email to withdraw permission, request access or deletion, '
                  'or tell us if you did not approve this request.')
    except HTTPException:
        with mail_lock:
            item['sending'] = False
        raise
    with mail_lock:
        if permissions.pop(data.token, None) is not item:
            raise HTTPException(410, 'A newer request replaced this link.')
    return {'approved': True}


@app.post('/signup/login')
def username_login(data: Login, request: Request):
    limit_attempts(request)
    password = data.password.get_secret_value()
    if 1 <= len(password) <= 128 and registry.NAME.fullmatch(data.username):
        address = registry.login_address(data.username, password)
        if address:
            return {'email': address}
    raise HTTPException(401, 'Check your username and password and try again.')


@app.post('/signup/approved')
def approved_in_another_tab(data: PermissionLink):
    return {'approved': registry.approved(data.token)}


@app.post('/signup/profile')
def account_profile(data: profiles.Session):
    return profiles.get_profile(data)


@app.post('/signup/rename')
def rename_username(data: profiles.Rename, request: Request):
    limit_attempts(request)
    return profiles.rename(data)


@app.post('/signup/edit')
def edit_profile(data: profiles.Edit, request: Request):
    limit_attempts(request)
    return profiles.edit_profile(data, site_origin(request), send_mail, validate_address, limit_delivery)


@app.post('/signup/recover')
def reset_request(data: profiles.Recovery, request: Request):
    address = data.email.strip()
    validate_address(address)
    limit_attempts(request)
    if not mail_configured():
        raise HTTPException(503, 'Email delivery is not set up yet.')
    limit_delivery(address)
    # Wait for the mail provider so a rejected request can be retried.
    profiles.deliver_resets(address, site_origin(request), send_mail)
    return {'requested': True}


@app.post('/signup/action')
def account_action(data: profiles.Action, request: Request):
    limit_attempts(request)
    return profiles.complete(data)


# Only publish UI assets, not the local checkout, data or Python environment.
ROOT = Path(__file__).resolve().parent
app.mount('/browser-data', StaticFiles(directory=ROOT / 'browser-data'), name='browser-data')
app.mount('/vendor', StaticFiles(directory=ROOT / 'vendor'), name='vendor')
app.mount('/fonts', StaticFiles(directory=ROOT / 'fonts'), name='fonts')


@app.get('/')
@app.get('/{asset}')
def frontend(asset: str = 'index.html'):
    if asset not in {'index.html', 'brain.svg', 'styles.css', 'app.js', 'training.js', 'browser-trainer.js', 'chat.js',
                     'projects.js', 'workspace.js', 'pieces.js', 'accounts.js', 'profile.js', 'firebase-config.js'}:
        raise HTTPException(404)
    return FileResponse(ROOT / asset)
