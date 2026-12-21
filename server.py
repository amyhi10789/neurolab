"""NeuroLab backend:  uvicorn server:app --reload --port 8000"""
import json
import logging
import os
import re
import smtplib
import ssl
import threading
import time
from email.message import EmailMessage
from threading import RLock
import secrets
from fastapi import Request
import uuid
from collections import OrderedDict
from pathlib import Path
from typing import Literal, Optional

import torch
import signup_registry as registry
from firebase_admin import auth
from firebase_admin.exceptions import FirebaseError
from google.auth.exceptions import GoogleAuthError
from fastapi import FastAPI, HTTPException
from fastapi.middleware.cors import CORSMiddleware
from fastapi.responses import FileResponse, StreamingResponse
from starlette.concurrency import run_in_threadpool
from fastapi.staticfiles import StaticFiles
from pydantic import BaseModel, SecretStr

import datasets
import trainer
from builder import ModelError, build_model, check_shapes, check_size, count_parameters, split_final_softmax

app = FastAPI(title='NeuroLab')
lookup_app = registry.app
app.add_middleware(CORSMiddleware,
                   allow_origins=['http://localhost:4173', 'http://127.0.0.1:4173'],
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
    batch_size: int = 32


class TrainRequest(BaseModel):
    task: str
    dataset: str
    model: list[Layer]
    training: TrainingSettings = TrainingSettings()
    train_id: Optional[str] = None   # lets the browser stop this run
    mode: Literal['simple', 'advanced'] = 'advanced'   # Simple caps the model at 10,000 parameters


def line(payload):
    return json.dumps(payload) + '\n'


@app.post('/train')
def train(request: TrainRequest):
    """Streams newline-delimited JSON: one {"type":"epoch"} per epoch, then {"type":"done"}."""
    spec = request.model_dump()
    stop = threading.Event()
    token = request.train_id if request.train_id and TRAIN_ID.fullmatch(request.train_id) else None
    if token:
        STOPS[token] = stop

    async def stream():
        # The training loop runs in a worker thread, one event at a time. If the browser goes away
        # (tab closed, blocks edited), this generator is cancelled and the finally block stops the loop.
        events = trainer.train(spec, stop=stop)
        try:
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
        except (ModelError, ValueError, FileNotFoundError) as error:
            yield line({'type': 'error', 'message': str(error)})
        except Exception as error:  # dataset download failures, etc.
            yield line({'type': 'error', 'message': f'Training failed: {error}'})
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
    shape = datasets.SHAPES.get(request.dataset)
    if shape is None:
        return {'ok': False, 'message': f'Unknown dataset "{request.dataset}".'}
    try:
        trainer.validate_training(request.training.model_dump())
        model, _ = split_final_softmax(build_model([l.model_dump() for l in request.model]))
        check_shapes(model, shape, datasets.CLASSES.get(request.dataset, 1))
    except (ModelError, ValueError) as error:
        return {'ok': False, 'message': str(error)}
    parameters = count_parameters(model)
    try:
        check_size(model, request.mode)
    except ModelError as error:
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
challenges = {}
deliveries = []
attempts = []


def send_mail(address, subject, body):
    if not all(os.environ.get(key) for key in MAIL_KEYS):
        raise HTTPException(503, 'Email delivery is not set up yet.')
    host, user, password, sender = (os.environ[key] for key in MAIL_KEYS)
    try:
        message = EmailMessage()
        message['From'] = sender
        message['To'] = address
        message['Subject'] = subject
        message.set_content(body)
        with smtplib.SMTP_SSL(host, 465, timeout=12, context=ssl.create_default_context()) as mail:
            mail.login(user, password)
            mail.send_message(message)
    except (OSError, ValueError, smtplib.SMTPException):
        raise HTTPException(503, 'Email delivery failed. Please try again later.') from None


def validate_address(address):
    if len(address) > 254 or not re.fullmatch(r"[A-Za-z0-9_.+%'-]+@[A-Za-z0-9.-]+[.][A-Za-z]{2,63}", address):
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


class CodeRequest(BaseModel):
    email: str
    username: str


class CodeCheck(BaseModel):
    challenge: str
    code: str


class Enrollment(BaseModel):
    ticket: str
    email: str
    username: str
    password: SecretStr


def validate_credentials(data):
    if not registry.NAME.fullmatch(data.username):
        raise HTTPException(400, 'Choose 3 to 20 letters, numbers or underscores.')
    if not 12 <= len(data.password.get_secret_value()) <= 128:
        raise HTTPException(400, 'Use a password with 12 to 128 characters.')


def check_pending(address, username):
    with mail_lock:
        prune_permissions()
        for item in permissions.values():
            if item['child'].casefold() == address.casefold():
                raise HTTPException(409, 'A request is already waiting for your parent or guardian.')
            if item['username'].lower() == username.lower():
                raise HTTPException(409, registry.TAKEN)


def prune_challenges():
    for key, record in list(challenges.items()):
        if record['expires'] <= time.monotonic():
            del challenges[key]


def check_email_available(address):
    try:
        auth.get_user_by_email(address, app=lookup_app)
    except auth.UserNotFoundError:
        return
    except (FirebaseError, GoogleAuthError, OSError, ValueError) as error:
        logging.getLogger('uvicorn.error').error('Email lookup failed: %r', error)
        raise HTTPException(503, 'Could not check this email. Please try again later.') from None
    raise HTTPException(409, 'This email is already registered. Try logging in.')


@app.post('/signup/send')
def issue_code(data: CodeRequest, request: Request):
    data.email = data.email.strip()
    validate_address(data.email)
    limit_attempts(request)
    check_email_available(data.email)
    registry.available(data.email, data.username)
    check_pending(data.email, data.username)
    limit_delivery(data.email)
    code = f'{secrets.randbelow(1000000):06d}'
    send_mail(data.email, 'Your NeuroLab verification code',
              f'Your NeuroLab code is {code}. It expires in 10 minutes.\n'
              'Enter it only in NeuroLab. If you did not request it, ignore this message.')
    key = secrets.token_urlsafe(32)
    with mail_lock:
        prune_challenges()
        for old, record in list(challenges.items()):
            if record.get('code') and record['email'].casefold() == data.email.casefold():
                del challenges[old]
        challenges[key] = dict(email=data.email, code=code, tries=5, expires=time.monotonic()+600)
    return {'challenge': key}


@app.post('/signup/check')
def check_code(data: CodeCheck):
    with mail_lock:
        prune_challenges()
        record = challenges.get(data.challenge)
        if not record or 'code' not in record:
            raise HTTPException(400, 'Request a new code.')
        record['tries'] -= 1
        if not re.fullmatch('[0-9]{6}', data.code) or not secrets.compare_digest(record['code'], data.code):
            if record['tries'] <= 0:
                del challenges[data.challenge]
                raise HTTPException(400, 'Too many attempts. Request a new code.')
            raise HTTPException(400, 'That code does not match. Try again.')
        del challenges[data.challenge]
        ticket = secrets.token_urlsafe(32)
        challenges[ticket] = dict(email=record['email'], expires=time.monotonic()+900)
        return {'ticket': ticket}


def ticket_record(key):
    prune_challenges()
    record = challenges.get(key)
    if not record or 'code' in record:
        raise HTTPException(410, 'Verification expired. Please start again.')
    return record


@app.post('/signup/register')
def finish_registration(data: Enrollment):
    validate_credentials(data)
    with mail_lock:
        record = ticket_record(data.ticket)
        if record.get('parent') or record['email'] != data.email:
            raise HTTPException(400, 'Verify your email again.')
        del challenges[data.ticket]
    try:
        check_pending(data.email, data.username)
        registry.register(data.email, data.username, data.password.get_secret_value())
    except HTTPException:
        with mail_lock:
            challenges[data.ticket] = record
        raise
    return {'verified': True}


LINK_LIFETIME = 24 * 60 * 60
permissions = {}


def site_origin(request):
    # Do not build links from a caller-controlled Host or forwarded header.
    origin = os.environ.get('NEUROLAB_PUBLIC_URL', '').rstrip('/')
    if origin:
        if not re.fullmatch(r'https://[a-zA-Z0-9.-]+(?::[0-9]{1,5})?', origin):
            raise HTTPException(503, 'Check the NeuroLab public URL.')
        return origin
    port = (request.scope.get('server') or (None, 8000))[1] or 8000
    return f'http://localhost:{port}'


def prune_permissions():
    now = time.monotonic()
    for key, item in list(permissions.items()):
        if item['expires'] <= now and not item.get('sending'):
            del permissions[key]


def mailbox(address):
    local, domain = address.casefold().split('@')
    if domain in ('gmail.com', 'googlemail.com'):
        return local.split('+')[0].replace('.', '') + '@gmail.com'
    return address.casefold()


@app.post('/signup/parent-request')
def request_permission(data: Enrollment, request: Request):
    validate_credentials(data)
    data.email = data.email.strip()
    validate_address(data.email)
    origin = site_origin(request)
    with mail_lock:
        record = ticket_record(data.ticket)
        child = record['email']
        if mailbox(child) == mailbox(data.email):
            raise HTTPException(400, 'Use a different email for your parent or guardian.')
        del challenges[data.ticket]
    token = secrets.token_urlsafe(32)
    try:
        limit_attempts(request)
        registry.available(child, data.username)
        verifier = registry.hasher.hash(data.password.get_secret_value())
        with mail_lock:
            check_pending(child, data.username)
            permissions[token] = dict(child=child, guardian=data.email, uid=uuid.uuid4().hex,
                                      username=data.username, verifier=verifier, sending=True,
                                      origin=origin, expires=time.monotonic()+LINK_LIFETIME)
        limit_delivery(data.email)
        send_mail(data.email, 'Review a NeuroLab account request', f"""A child asked for your permission to join NeuroLab, a tool for learning to build and test models.

Review the request on NeuroLab and choose Approve account or Decline.
{origin}/?parent=1#{token}

This private link expires in 24 hours. Opening it does not grant permission.
If you do not recognize this request, decline or ignore it.

NeuroLab uses the verified child email, chosen username, a protected password verifier and your email for this request. Approval lets the child log in with Firebase and save private projects in Cloud Firestore. Gmail delivers these messages. The child can keep building as a guest without an account.

Reply to this email to ask questions, review or delete information, or withdraw permission.""")
    except HTTPException:
        with mail_lock:
            permissions.pop(token, None)
            record['parent'] = True
            challenges[data.ticket] = record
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
        name, domain = item['child'].split('@')
        return {'account': name[0] + '•••@' + domain}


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
            check_email_available(item['child'])
            registry.reserve(item['child'], item['username'], item['uid'], item['verifier'])
            item['approved'] = True
            del item['verifier']
        if not item.get('confirmed'):
            send_mail(item['guardian'], 'NeuroLab permission confirmation',
                      'You approved a child account for private projects on NeuroLab. '
                      'Reply to this email to withdraw permission, request access or deletion, '
                      'or tell us if you did not approve this request.')
            item['confirmed'] = True
        send_mail(item['child'], 'Your NeuroLab account has been approved!',
                  'Your parent or guardian approved your NeuroLab account!\n\n'
                  'Log in with the email and password you chose when you signed up.\n'
                  f"{item['origin']}/#/login\n\n"
                  'If you did not request this, please reply to let us know.')
    except HTTPException:
        with mail_lock:
            item['sending'] = False
        raise
    with mail_lock:
        if permissions.pop(data.token, None) is not item:
            raise HTTPException(410, 'A newer request replaced this link.')
    return {'approved': True}


class Login(BaseModel):
    email: str
    password: SecretStr


@app.post('/signup/first-login')
def first_login(data: Login, request: Request):
    address = data.email.strip()
    validate_address(address)
    limit_attempts(request)
    password = data.password.get_secret_value()
    return {'ready': 12 <= len(password) <= 128 and registry.first_login(address, password)}


@app.post('/signup/approved')
def approved_in_another_tab(data: PermissionLink):
    return {'approved': registry.approved(data.token)}


# Only publish UI assets, not the local checkout, data or Python environment.
ROOT = Path(__file__).resolve().parent
app.mount('/fonts', StaticFiles(directory=ROOT / 'fonts'), name='fonts')


@app.get('/')
@app.get('/{asset}')
def frontend(asset: str = 'index.html'):
    if asset not in {'index.html', 'brain.svg', 'styles.css', 'app.js', 'training.js',
                     'projects.js', 'workspace.js', 'pieces.js', 'accounts.js', 'firebase-config.js'}:
        raise HTTPException(404)
    return FileResponse(ROOT / asset)