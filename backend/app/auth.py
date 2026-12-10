"""Simple username/password accounts with bearer tokens (no external dependencies)."""

import hashlib
import hmac
import re
import secrets
import time
from collections import defaultdict, deque
from datetime import timedelta

from fastapi import APIRouter, Depends, Header, HTTPException, Request
from sqlmodel import Session, delete, func, select

from .config import settings
from .db import get_session
from .models import AuthToken, Credentials, LoginResult, Profile, User, UserRead, utcnow

router = APIRouter(prefix="/api/auth", tags=["auth"])

USERNAME_RE = re.compile(r"^[a-zA-Z0-9_.-]{3,32}$")
MIN_PASSWORD = 8
_SCRYPT = {"n": 2**14, "r": 8, "p": 1, "dklen": 32}


# ---------- passwords & tokens ----------


def hash_password(password: str) -> str:
    salt = secrets.token_bytes(16)
    digest = hashlib.scrypt(password.encode(), salt=salt, **_SCRYPT)
    return f"scrypt${salt.hex()}${digest.hex()}"


def verify_password(password: str, stored: str) -> bool:
    try:
        _, salt_hex, digest_hex = stored.split("$")
    except ValueError:
        return False
    digest = hashlib.scrypt(password.encode(), salt=bytes.fromhex(salt_hex), **_SCRYPT)
    return hmac.compare_digest(digest.hex(), digest_hex)


def _token_hash(token: str) -> str:
    return hashlib.sha256(token.encode()).hexdigest()


def issue_token(session: Session, user: User) -> LoginResult:
    token = secrets.token_urlsafe(32)
    session.add(AuthToken(token_hash=_token_hash(token), user_id=user.id))
    session.commit()
    return LoginResult(token=token, user=UserRead(id=user.id, username=user.username))


# ---------- brute-force protection ----------

MAX_FAILURES = 5
FAILURE_WINDOW_S = 15 * 60
_failures: dict[str, deque[float]] = defaultdict(deque)


def _check_rate(key: str) -> None:
    q = _failures[key]
    now = time.monotonic()
    while q and now - q[0] > FAILURE_WINDOW_S:
        q.popleft()
    if len(q) >= MAX_FAILURES:
        raise HTTPException(429, "Too many failed attempts. Try again in 15 minutes.")


def _record_failure(key: str) -> None:
    _failures[key].append(time.monotonic())


# ---------- dependency ----------


def current_user(authorization: str = Header(default=""), session: Session = Depends(get_session)) -> User:
    scheme, _, token = authorization.partition(" ")
    if scheme.lower() != "bearer" or not token:
        raise HTTPException(401, "Not logged in")
    row = session.get(AuthToken, _token_hash(token))
    if row is None:
        raise HTTPException(401, "Session expired, please log in again")
    created = row.created_at if row.created_at.tzinfo else row.created_at.replace(tzinfo=utcnow().tzinfo)
    if utcnow() - created > timedelta(days=settings.token_ttl_days):
        session.delete(row)
        session.commit()
        raise HTTPException(401, "Session expired, please log in again")
    user = session.get(User, row.user_id)
    if user is None:
        raise HTTPException(401, "Account not found")
    return user


# ---------- routes ----------


def _user_count(session: Session) -> int:
    return session.exec(select(func.count()).select_from(User)).one()


@router.get("/config")
def auth_config(session: Session = Depends(get_session)):
    first = _user_count(session) == 0
    return {"signup_open": first or bool(settings.signup_code), "signup_code_required": bool(settings.signup_code)}


@router.post("/signup", response_model=LoginResult, status_code=201)
def signup(creds: Credentials, request: Request, session: Session = Depends(get_session)):
    rate_key = f"signup:{request.client.host if request.client else ''}"
    _check_rate(rate_key)
    if settings.signup_code:
        if not hmac.compare_digest(creds.signup_code.strip(), settings.signup_code):
            _record_failure(rate_key)
            raise HTTPException(403, "Wrong sign-up code")
    elif _user_count(session) > 0:
        raise HTTPException(403, "Sign-up is closed. Ask the server owner for a sign-up code.")
    username = creds.username.strip().lower()
    if not USERNAME_RE.match(username):
        raise HTTPException(400, "Username must be 3-32 characters: letters, numbers, . _ -")
    if len(creds.password) < MIN_PASSWORD:
        raise HTTPException(400, f"Password must be at least {MIN_PASSWORD} characters")
    if session.exec(select(User).where(User.username == username)).first():
        raise HTTPException(409, "That username is taken")
    user = User(username=username, password_hash=hash_password(creds.password))
    session.add(user)
    session.flush()
    session.add(Profile(user_id=user.id, name=creds.username.strip()))
    session.commit()
    session.refresh(user)
    return issue_token(session, user)


@router.post("/login", response_model=LoginResult)
def login(creds: Credentials, request: Request, session: Session = Depends(get_session)):
    username = creds.username.strip().lower()
    rate_key = f"login:{username}:{request.client.host if request.client else ''}"
    _check_rate(rate_key)
    user = session.exec(select(User).where(User.username == username)).first()
    if user is None or not verify_password(creds.password, user.password_hash):
        _record_failure(rate_key)
        raise HTTPException(401, "Wrong username or password")
    return issue_token(session, user)


@router.get("/me", response_model=UserRead)
def me(user: User = Depends(current_user)):
    return UserRead(id=user.id, username=user.username)


@router.post("/logout", status_code=204)
def logout(authorization: str = Header(default=""), session: Session = Depends(get_session)):
    token = authorization.partition(" ")[2]
    if token:
        session.exec(delete(AuthToken).where(AuthToken.token_hash == _token_hash(token)))
        session.commit()
