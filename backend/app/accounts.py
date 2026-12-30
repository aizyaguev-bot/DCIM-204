"""Optional database-backed accounts; no shared-password bypass in account mode."""
import asyncio
import hashlib
import json
import logging
import posixpath
import re
import secrets
import time
import uuid
from typing import Literal
from urllib.parse import urlsplit

from fastapi import APIRouter, HTTPException, Request, Response
from pydantic import BaseModel, ConfigDict, Field, field_validator
from sqlalchemy import case, delete, func, select, update
from sqlalchemy.exc import IntegrityError, SQLAlchemyError
from starlette.requests import HTTPConnection
from starlette.responses import JSONResponse

from .config import get_settings
from .database import AsyncSessionLocal
from .models import AuthThrottle, User, UserSession

router = APIRouter(prefix="/api", tags=["accounts"])
log = logging.getLogger(__name__)
COOKIE = "dcim_session"
DEFAULT_PREFS = {"start_page": "dashboard", "refresh_seconds": 15, "confirm_power": True, "compact_racks": False}
PUBLIC = {"/api/auth/status", "/api/auth/login", "/api/auth/register"}
ROLES = {"Viewer": 0, "Operator": 1, "Admin": 2}
RENEW_SECONDS = 3600   # a kept ("Keep me signed in") session is renewed, in the database and the cookie, at most this often
RENEW_RETRY_SECONDS = 60   # after a failed renewal write this session is not tried again for this long (this process)
_renew_failed = {}   # session hash -> time of its last failed renewal write
TWIN_ASSETS = {".html", ".htm", ".js", ".mjs", ".css", ".svg", ".png", ".jpg", ".jpeg", ".gif", ".webp", ".ico", ".woff", ".woff2", ".ttf", ".map"}


def hash_password(password):
    salt = secrets.token_bytes(16)
    value = hashlib.scrypt(password.encode(), salt=salt, n=16384, r=8, p=5, dklen=64, maxmem=64*1024*1024)
    return f"scrypt${salt.hex()}${value.hex()}"


def verify_password(password, encoded):
    try:
        scheme, salt, expected = encoded.split("$")
        if scheme != "scrypt": return False
        value = hashlib.scrypt(password.encode(), salt=bytes.fromhex(salt), n=16384, r=8, p=5, dklen=64, maxmem=64*1024*1024)
        return secrets.compare_digest(value.hex(), expected)
    except (ValueError, TypeError):
        return False


def public_user(user):
    try: preferences = {**DEFAULT_PREFS, **json.loads(user.preferences_json)}
    except (ValueError, TypeError): preferences = DEFAULT_PREFS.copy()
    return {key: getattr(user, key) for key in ("id", "username", "name", "email", "role", "enabled", "must_change_password", "created_at", "last_login_at")} | {"preferences": preferences}


async def bootstrap_admin():
    settings = get_settings()
    if not settings.accounts_enabled or not settings.lab_manager_password: return
    async with AsyncSessionLocal() as db:
        if await db.scalar(select(func.count()).select_from(User)): return
        username = settings.accounts_admin_username.strip().lower()
        if not re.fullmatch(r"[a-z0-9][a-z0-9._-]{2,31}", username):
            raise RuntimeError("ACCOUNTS_ADMIN_USERNAME must be a valid username")
        db.add(User(id="initial-admin", username=username, name="Lab Admin", role="Admin", enabled=True,
                    password_hash=await asyncio.to_thread(hash_password, settings.lab_manager_password), created_at=time.time()))
        try: await db.commit()
        except IntegrityError: await db.rollback()  # another worker initialized it


def session_seconds(remember):
    """How long a new or renewed session lasts. Only a kept session gets the long, sliding lifetime."""
    settings = get_settings()
    if remember: return getattr(settings, "accounts_remember_days", 365) * 86400
    return settings.accounts_session_hours * 3600


def set_session_cookie(response, raw, seconds, connection):
    response.set_cookie(COOKIE, raw, max_age=seconds, httponly=True, samesite="lax",
                        secure=get_settings().accounts_secure_cookie or connection.url.scheme == "https", path="/")


async def identity(connection):
    token = connection.cookies.get(COOKIE, "")
    if not token or len(token) > 128: return None
    digest = hashlib.sha256(token.encode()).hexdigest()
    async with AsyncSessionLocal() as db:
        row = (await db.execute(select(UserSession, User).join(User, User.id == UserSession.user_id).where(
            UserSession.token_hash == digest, UserSession.expires_at > time.time(), User.enabled.is_(True)
        ))).first()
        if not row: return None
        session, user = row
        return {"user": public_user(user), "csrf_token": session.csrf_token, "session_hash": digest,
                "remember": bool(session.remember), "renewed_at": session.renewed_at or 0}


async def renew(current):
    """Slides a kept session: when its last renewal is an hour old or more, it lasts ACCOUNTS_REMEMBER_DAYS from now.
    Returns the new lifetime in seconds when this call renewed it, else None. A compare-and-set on renewed_at means
    that of requests arriving together only one writes, so a session row is written at most once per hour."""
    if not current or not current.get("remember"): return None
    now = time.time()
    if now - current.get("renewed_at", 0) < RENEW_SECONDS: return None
    digest = current["session_hash"]
    # Renewal is best effort: the session still has months left, so a database that cannot take the write (locked
    # past its timeout, disk full, read-only) never fails the request, and is not retried on every request.
    if now - _renew_failed.get(digest, 0) < RENEW_RETRY_SECONDS: return None
    seconds = session_seconds(True)
    try:
        async with AsyncSessionLocal() as db:
            try:
                result = await db.execute(update(UserSession).where(
                    UserSession.token_hash == digest, UserSession.renewed_at == current["renewed_at"],
                    UserSession.expires_at > now,
                ).values(expires_at=now + seconds, renewed_at=now))
                await db.commit()
            except SQLAlchemyError:
                try: await db.rollback()
                except SQLAlchemyError: pass
                raise
    except SQLAlchemyError as error:
        if len(_renew_failed) >= 10000: _renew_failed.clear()   # bounded: one entry per failing session at most
        _renew_failed[digest] = now
        log.warning("Kept session not renewed (the request continues): %s", error.__class__.__name__)
        return None
    _renew_failed.pop(digest, None)
    if not result.rowcount: return None
    current["renewed_at"] = now
    return seconds


async def session_exists(digest):
    """True while the session row is still there. A slow response that renewed its session must not put the cookie
    back after this browser signed out, changed its password or signed in again meanwhile (that row is gone)."""
    try:
        async with AsyncSessionLocal() as db:
            return bool(await db.scalar(select(func.count()).select_from(UserSession).where(UserSession.token_hash == digest)))
    except SQLAlchemyError:
        return False   # unknown: the browser keeps the cookie it has, which is still valid for months


def renewed_cookie_send(send, connection, seconds):
    """Wraps an ASGI send so the response renews the session cookie's Max-Age, unless the endpoint set or cleared
    that cookie itself (sign-in, password change, sign-out). The renewed cookie keeps every attribute it was issued with."""
    template = Response()
    set_session_cookie(template, connection.cookies.get(COOKIE, ""), seconds, connection)
    header = template.headers["set-cookie"].encode("latin-1")
    prefix = COOKIE.encode() + b"="
    digest = hashlib.sha256(connection.cookies.get(COOKIE, "").encode()).hexdigest()

    async def wrapped(message):
        if message["type"] == "http.response.start":
            headers = list(message.get("headers") or [])
            if not any(key.lower() == b"set-cookie" and value.lstrip().startswith(prefix) for key, value in headers)                     and await session_exists(digest):
                headers.append((b"set-cookie", header))
                # A response carrying the session cookie must never be stored by a shared cache.
                if not any(key.lower() == b"cache-control" for key, _ in headers): headers.append((b"cache-control", b"private"))
                message = {**message, "headers": headers}
        await send(message)
    return wrapped


def required_role(path, method):
    if path == "/api/ssh" or path.startswith("/api/ssh/"):
        if path == "/api/ssh/status" and method == "GET": return "Viewer"
        if path == "/api/ssh/key" and method == "GET": return "Operator"
        if method == "GET" and re.fullmatch(r"/api/ssh/[a-z0-9][a-z0-9_-]{0,127}/terminal", path): return "Operator"
        if path == "/api/ssh/use" and method == "GET": return "Viewer"
        if path == "/api/ssh/use/addresses" and method in ("GET", "PUT"): return "Operator"
        if method == "POST" and re.fullmatch(r"/api/ssh/use(/[a-z0-9][a-z0-9_-]{0,127})?/check", path): return "Operator"
        return "Admin"
    # Which PXE image a server has is for everybody; reading and burning are Operator writes (the default below), where the
    # menu is and which servers may be burnt is the Admin's.
    if path == "/api/server-images/settings": return "Admin"
    if path == "/api/pxe" or path.startswith("/api/pxe/"):
        return "Admin" if re.fullmatch(r"/api/pxe/jobs/[^/]+/acknowledge", path) else "Operator"
    if (path == "/api/engineers" or path.startswith("/api/engineers/")) and method not in ("GET", "HEAD", "OPTIONS"): return "Admin"
    if path == "/api/opt-owners" and method not in ("GET", "HEAD", "OPTIONS"): return "Admin"
    # Removed servers: every page reads the list to hide them; removing and restoring are Admin only.
    if (path == "/api/removed-servers" or path.startswith("/api/removed-servers/")) and method not in ("GET", "HEAD", "OPTIONS"): return "Admin"
    if path == "/api/users" or path.startswith("/api/users/"): return "Admin"
    if path.startswith("/api/kvms/") and any(part in path for part in ("/proxy", "/autologin", "/console-url", "/viewer")):
        return "Operator"
    # The assistant's Anthropic API key (Admin page): every method, reads included, is Admin only.
    if path == "/api/assistant/key": return "Admin"
    # Action previews include impact lists, so their reads require Operator as well as their writes.
    if method == "GET" and re.fullmatch(r"/api/assistant/actions/config", path): return "Viewer"
    if re.fullmatch(r"/api/assistant/actions(?:/.*)?", path): return "Operator"
    # Lab assistant: asking and resetting one's own conversation are Viewer writes; every other assistant write
    # (work items) keeps the Operator default below, and its other reads are Viewer like any GET.
    if method == "POST" and re.fullmatch(r"/api/assistant/chat", path): return "Viewer"
    if method == "DELETE" and re.fullmatch(r"/api/assistant/conversations/[0-9a-f]{32}", path): return "Viewer"
    if re.fullmatch(r"/api/devices/connections(?:\.csv)?", path): return "Operator"
    # Device names: the live compare contacts the PDU/KVM, so even its GET is Operator; the push POST keeps the Operator
    # default below; /api/devices/name-sync/status reads the database only and stays Viewer like any GET.
    if re.fullmatch(r"/api/devices/[^/]+/device-names", path): return "Operator"
    # Cooling unit history names who saved each version, so its read is Operator too; restoring is an Operator write.
    if path == "/api/chillers/history": return "Operator"
    if path == "/api/chillers/restore": return "Operator"
    # Delete and restore (v2 spec section D): Operators delete units and 3D-only records, and the handlers ask for an
    # Admin for servers, PDUs, KVMs, racks and cooling units; the Deleted list's read is Operator; Delete forever is Admin.
    if path == "/api/lab" or path.startswith("/api/lab/"):
        return "Admin" if method == "DELETE" else "Operator"
    if method in ("GET", "HEAD", "OPTIONS"): return "Viewer"
    if path in ("/api/auth/logout", "/api/me", "/api/me/password", "/api/me/preferences", "/api/me/end-other-sessions"): return "Viewer"
    if path == "/api/devices" or re.fullmatch(r"/api/devices/[^/]+", path):
        if path not in ("/api/devices/rename-opt", "/api/devices/direct-label", "/api/devices/move-server",
                        "/api/devices/clear-server"): return "Admin"
    return "Operator"


def same_origin(connection):
    origin = connection.headers.get("origin")
    if not origin: return connection.headers.get("sec-fetch-site") != "cross-site"
    expected = urlsplit(str(connection.url))
    supplied = urlsplit(origin)
    scheme = {"ws": "http", "wss": "https"}.get(expected.scheme, expected.scheme)
    return supplied.scheme == scheme and supplied.netloc == expected.netloc


def kvm_proxy_path(path):
    return re.fullmatch(r"/api/kvms/[^/]+/proxy(/.*)?", path) is not None


def twin_private(path):
    """Under /twin/ only web assets and the folder index are public; lab-data.json and every other file need a
    session. An allowlist, because Windows also serves a file as LAB-DA~1.JSO, lab-data.json. or lab-data.json::$DATA."""
    if not path.lower().startswith("/twin/"): return False
    rel = posixpath.normpath("/" + path[6:].replace("\\", "/")).lstrip("/")
    return bool(rel) and posixpath.splitext(rel)[1].lower() not in TWIN_ASSETS


def is_health_read(scope):
    """Match the literal probe, not a trailing slash, encoded alias or WebSocket."""
    return (scope["type"] == "http" and scope.get("method") == "GET"
            and scope.get("path") == "/api/health" and scope.get("raw_path") == b"/api/health")


class AccountAccess:
    def __init__(self, app): self.app = app

    async def __call__(self, scope, receive, send):
        if scope["type"] not in ("http", "websocket") or not get_settings().accounts_enabled:
            return await self.app(scope, receive, send)
        # Unlike other public reads, liveness must not look up or renew even a valid session.
        if is_health_read(scope):
            return await self.app(scope, receive, send)
        path = scope.get("path", "").rstrip("/")
        # Static assets stay public so the sign-in screen can load.
        if not (path.startswith("/api") or path in ("/docs", "/redoc", "/openapi.json") or twin_private(path)):
            return await self.app(scope, receive, send)
        connection = HTTPConnection(scope)
        method = scope.get("method", "GET")
        unsafe = method not in ("GET", "HEAD", "OPTIONS")

        async def deny(status, detail):
            current_account = scope.get("state", {}).get("account")
            if current_account and (path == "/api/ssh" or path.startswith("/api/ssh/")):
                # Only signed-in, same-origin denials belong in the SSH audit.
                try:
                    if same_origin(connection):
                        from . import ssh_store
                        by = current_account["user"]
                        async with AsyncSessionLocal() as audit_db:
                            await ssh_store.audit_event(audit_db, by, "denied", end_reason="denied",
                                                        client_ip=connection.client.host if connection.client else "")
                except Exception:
                    pass  # Audit availability can never turn a denied request into an allowed request.
            if scope["type"] == "websocket": await send({"type":"websocket.close", "code":4403 if status == 403 else 4401})
            else: await JSONResponse({"detail":detail}, status_code=status, headers={"Cache-Control":"no-store"})(scope, receive, send)

        if (unsafe or scope["type"] == "websocket") and not same_origin(connection):
            return await deny(403, "Cross-origin action rejected")
        current = await identity(connection)
        # Only HTTP answers can carry the cookie, so only they renew: the database row and the cookie move together.
        renewed = await renew(current) if scope["type"] == "http" else None
        if renewed:
            # deny() and the app below both answer through this send.
            send = renewed_cookie_send(send, connection, renewed)
        scope.setdefault("state", {})["account"] = current
        if path in PUBLIC:
            return await self.app(scope, receive, send)
        # The deployed version is public for plain GET only, so a release can be confirmed without signing in.
        if scope["type"] == "http" and method == "GET" and path == "/api/version":
            return await self.app(scope, receive, send)
        if not current: return await deny(401, "Sign in to continue")
        user = current["user"]
        if user["must_change_password"] and path not in ("/api/me", "/api/me/password", "/api/auth/logout"):
            return await deny(403, "Change your temporary password in Account settings first")
        if ROLES[user["role"]] < ROLES[required_role(path, method)]:
            return await deny(403, "Your role does not allow this action")
        # The KVM's own web client cannot send the CSRF header; its proxied writes rely on an explicit same-origin Origin.
        if unsafe and kvm_proxy_path(path):
            if not connection.headers.get("origin"): return await deny(403, "Cross-origin action rejected")
        elif unsafe and not secrets.compare_digest(connection.headers.get("x-dcim-csrf", "").encode(), current["csrf_token"].encode()):
            return await deny(403, "Refresh the page and retry (invalid CSRF token)")
        await self.app(scope, receive, send)


def account(request):
    if not get_settings().accounts_enabled: raise HTTPException(404, "User accounts are not enabled")
    value = getattr(request.state, "account", None)
    if not value: raise HTTPException(401, "Sign in to continue")
    return value


class Input(BaseModel):
    model_config = ConfigDict(extra="forbid")


class Credentials(Input):
    username: str = Field(min_length=1, max_length=32)
    password: str = Field(min_length=1, max_length=256, repr=False)


class Remember(Input):
    # "Keep me signed in": sign-in and sign-up only. Omitted = the short session clients got before the option existed.
    remember: bool = False


class Login(Credentials, Remember):
    pass


class AccountFields(Credentials):
    name: str = Field(min_length=1, max_length=120)
    password: str = Field(min_length=8, max_length=256, repr=False)

    @field_validator("username")
    @classmethod
    def username_valid(cls, value):
        value = value.strip().lower()
        if not re.fullmatch(r"[a-z0-9][a-z0-9._-]{2,31}", value): raise ValueError("Use 3–32 letters, digits, dots, dashes or underscores")
        return value

    @field_validator("name")
    @classmethod
    def name_valid(cls, value):
        if not value.strip(): raise ValueError("Full name is required")
        return value.strip()


class Registration(AccountFields, Remember):
    pass


class NewUser(AccountFields):
    # An admin creating a user issues no session, so "remember" is rejected here (extra=forbid).
    role: Literal["Admin", "Operator", "Viewer"] = "Viewer"


class UserUpdate(Input):
    role: Literal["Admin", "Operator", "Viewer"] | None = None
    enabled: bool | None = None


class Profile(Input):
    name: str = Field(min_length=1, max_length=120)
    email: str = Field(default="", max_length=254)

    @field_validator("name")
    @classmethod
    def name_valid(cls, value): return AccountFields.name_valid(value)

    @field_validator("email")
    @classmethod
    def email_valid(cls, value):
        value = value.strip()
        if value and not re.fullmatch(r"[^\s@]+@[^\s@]+\.[^\s@]+", value): raise ValueError("Enter a valid email address")
        return value


class PasswordChange(Input):
    current_password: str = Field(min_length=1, max_length=256, repr=False)
    new_password: str = Field(min_length=8, max_length=256, repr=False)


class Preferences(Input):
    start_page: Literal["dashboard", "racks", "inventory", "power", "consoles", "scan", "monitoring"] = "dashboard"
    refresh_seconds: Literal[5, 15, 30, 60] = 15
    confirm_power: bool = True
    compact_racks: bool = False


async def throttle(request, username):
    """Counts one attempt per client address and per username; returns the counter keys so a success can be refunded."""
    now = time.time()
    peer = request.client.host if request.client else "unknown"
    keys = []
    for key, limit in (("ip:" + peer, 50), ("user:" + username.strip().lower(), 10)):
        key = hashlib.sha256(key.encode()).hexdigest()
        keys.append(key)
        async with AsyncSessionLocal() as db:
            await db.execute(delete(AuthThrottle).where(AuthThrottle.window_at < now - 3600))
            values = {"attempts":case((AuthThrottle.window_at < now-300, 1), else_=AuthThrottle.attempts+1),
                      "window_at":case((AuthThrottle.window_at < now-300, now), else_=AuthThrottle.window_at)}
            attempts = (await db.execute(update(AuthThrottle).where(AuthThrottle.key == key).values(**values).returning(AuthThrottle.attempts))).scalar_one_or_none()
            if attempts is None:
                db.add(AuthThrottle(key=key, attempts=1, window_at=now))
                try: await db.commit()
                except IntegrityError:
                    await db.rollback()
                    attempts = (await db.execute(update(AuthThrottle).where(AuthThrottle.key == key).values(**values).returning(AuthThrottle.attempts))).scalar_one()
            await db.commit()
            if attempts and attempts > limit: raise HTTPException(429, "Too many attempts. Try again in five minutes.", headers={"Retry-After":"300"})
    return keys


async def refund(db, keys):
    """Gives back the attempt a successful sign-in or password change counted. Never resets or deletes a counter,
    so failures stay counted; the caller's commit applies it."""
    for key in keys:
        await db.execute(update(AuthThrottle).where(AuthThrottle.key == key, AuthThrottle.attempts > 0)
                         .values(attempts=AuthThrottle.attempts - 1))


async def issue_session(db, user, request, response, remember=False):
    raw = secrets.token_urlsafe(32)
    csrf = secrets.token_urlsafe(32)
    seconds = session_seconds(remember)
    now = time.time()
    await db.execute(delete(UserSession).where(UserSession.expires_at <= now))
    db.add(UserSession(token_hash=hashlib.sha256(raw.encode()).hexdigest(), user_id=user.id, csrf_token=csrf, expires_at=now+seconds,
                       remember=bool(remember), renewed_at=now))
    set_session_cookie(response, raw, seconds, request)
    response.headers["Cache-Control"] = "no-store"
    return {"user":public_user(user), "csrf_token":csrf}


@router.get("/auth/status")
async def auth_status(request: Request, response: Response):
    response.headers["Cache-Control"] = "no-store"
    if not get_settings().accounts_enabled: return {"mode":"legacy", "user":None}
    current = getattr(request.state, "account", None)
    async with AsyncSessionLocal() as db:
        setup_required = not bool(await db.scalar(select(func.count()).select_from(User)))
    return {"mode":"accounts", "registration_enabled":get_settings().accounts_registration_enabled and not setup_required,
            "setup_required":setup_required, "user":current["user"] if current else None, "csrf_token":current["csrf_token"] if current else None}


@router.post("/auth/login")
async def login(body: Login, request: Request, response: Response):
    if not get_settings().accounts_enabled: raise HTTPException(404, "User accounts are not enabled")
    keys = await throttle(request, body.username)
    async with AsyncSessionLocal() as db:
        user = await db.scalar(select(User).where(User.username == body.username.strip().lower()))
        # Run the same password work for unknown names to avoid a cheap username oracle.
        encoded = user.password_hash if user else "scrypt$" + "00"*16 + "$" + "00"*64
        valid = await asyncio.to_thread(verify_password, body.password, encoded)
        if not valid or not user or not user.enabled: raise HTTPException(401, "Wrong username or password, or this account is disabled.")
        user.last_login_at = time.time()
        old = getattr(request.state, "account", None)
        if old: await db.execute(delete(UserSession).where(UserSession.token_hash == old["session_hash"]))
        result = await issue_session(db, user, request, response, remember=body.remember)
        await refund(db, keys)
        await db.commit()
        return result


@router.post("/auth/register", status_code=201)
async def register(body: Registration, request: Request, response: Response):
    settings = get_settings()
    if not settings.accounts_enabled or not settings.accounts_registration_enabled: raise HTTPException(403, "Ask a lab admin to create your account")
    await throttle(request, body.username)
    async with AsyncSessionLocal() as db:
        if not await db.scalar(select(func.count()).select_from(User)): raise HTTPException(403, "An administrator must initialize accounts first")
        user = User(id=str(uuid.uuid4()), username=body.username, name=body.name, role="Viewer", enabled=True, created_at=time.time(),
                    email="", preferences_json="{}", must_change_password=False, password_hash=await asyncio.to_thread(hash_password, body.password))
        db.add(user)
        try: await db.flush()
        except IntegrityError: raise HTTPException(409, "Username is already taken")
        result = await issue_session(db, user, request, response, remember=body.remember)
        await db.commit()
        return result


@router.post("/auth/logout")
async def logout(request: Request, response: Response):
    current = account(request)
    async with AsyncSessionLocal() as db:
        await db.execute(delete(UserSession).where(UserSession.token_hash == current["session_hash"]))
        await db.commit()
    response.delete_cookie(COOKIE, path="/")
    return {"ok":True}


@router.get("/me")
async def me(request: Request): return account(request)["user"]


@router.put("/me")
async def profile(body: Profile, request: Request):
    current = account(request)
    async with AsyncSessionLocal() as db:
        user = await db.get(User, current["user"]["id"])
        user.name, user.email = body.name, body.email
        await db.commit()
        return public_user(user)


@router.put("/me/preferences")
async def preferences(body: Preferences, request: Request):
    current = account(request)
    async with AsyncSessionLocal() as db:
        user = await db.get(User, current["user"]["id"])
        user.preferences_json = json.dumps(body.model_dump())
        await db.commit()
        return public_user(user)


@router.put("/me/password")
async def password_change(body: PasswordChange, request: Request, response: Response):
    current = account(request)
    keys = await throttle(request, current["user"]["username"])
    async with AsyncSessionLocal() as db:
        user = await db.get(User, current["user"]["id"])
        if not await asyncio.to_thread(verify_password, body.current_password, user.password_hash): raise HTTPException(400, "Current password is wrong")
        if user.must_change_password and await asyncio.to_thread(verify_password, body.new_password, user.password_hash):
            await refund(db, keys)   # the current password was right; only the choice of new one is refused
            await db.commit()
            raise HTTPException(400, "Choose a new password; the temporary password cannot be kept")
        user.password_hash = await asyncio.to_thread(hash_password, body.new_password)
        user.must_change_password = False
        await db.execute(delete(UserSession).where(UserSession.user_id == user.id))
        # Every session of the account ends; this browser gets a new one that is kept only if its old one was.
        result = await issue_session(db, user, request, response, remember=current.get("remember", False))
        await refund(db, keys)
        await db.commit()
        return result


@router.post("/me/end-other-sessions")
async def end_other_sessions(request: Request):
    """Signs this account out of every other browser (a lost laptop, an old TV); this browser stays signed in."""
    current = account(request)
    async with AsyncSessionLocal() as db:
        result = await db.execute(delete(UserSession).where(UserSession.user_id == current["user"]["id"],
                                                            UserSession.token_hash != current["session_hash"]))
        await db.commit()
    return {"ended": result.rowcount or 0}


@router.get("/users")
async def users(request: Request):
    account(request)
    async with AsyncSessionLocal() as db:
        return [public_user(user) for user in (await db.scalars(select(User).order_by(User.username))).all()]


@router.post("/users", status_code=201)
async def create_user(body: NewUser, request: Request):
    account(request)
    async with AsyncSessionLocal() as db:
        user = User(id=str(uuid.uuid4()), username=body.username, name=body.name, role=body.role, created_at=time.time(),
                    password_hash=await asyncio.to_thread(hash_password, body.password), must_change_password=True)
        db.add(user)
        try: await db.commit()
        except IntegrityError: raise HTTPException(409, "Username is already taken")
        await db.refresh(user)
        return public_user(user)


@router.patch("/users/{user_id}")
async def change_user(user_id: str, body: UserUpdate, request: Request):
    current = account(request)
    if user_id == current["user"]["id"]: raise HTTPException(400, "You cannot change your own role or account status")
    async with AsyncSessionLocal() as db:
        active_admins = select(func.count()).select_from(User).where(User.role == "Admin", User.enabled.is_(True)).scalar_subquery()
        guard = (User.role != "Admin") | User.enabled.is_(False) | (active_admins > 1)
        values = body.model_dump(exclude_none=True)
        if not values: raise HTTPException(400, "No changes supplied")
        result = await db.execute(update(User).where(User.id == user_id, guard).values(**values))
        if not result.rowcount: raise HTTPException(400, "User does not exist or is the last active administrator")
        # Revoke existing sessions on every permission/status change.
        await db.execute(delete(UserSession).where(UserSession.user_id == user_id))
        await db.commit()
        return public_user(await db.get(User, user_id))


@router.delete("/users/{user_id}")
async def delete_user(user_id: str, request: Request):
    current = account(request)
    if user_id == current["user"]["id"]: raise HTTPException(400, "You cannot remove your own account")
    async with AsyncSessionLocal() as db:
        active_admins = select(func.count()).select_from(User).where(User.role == "Admin", User.enabled.is_(True)).scalar_subquery()
        guard = (User.role != "Admin") | User.enabled.is_(False) | (active_admins > 1)
        # Sessions have no business history; inventory and monitor history are untouched.
        await db.execute(delete(UserSession).where(UserSession.user_id == user_id))
        result = await db.execute(delete(User).where(User.id == user_id, guard))
        if not result.rowcount: raise HTTPException(400, "User does not exist or is the last active administrator")
        await db.commit()
        return {"ok":True}


@router.post("/users/{user_id}/end-sessions")
async def end_sessions(user_id: str, request: Request):
    """Admin: signs a user out everywhere without changing the account (a lost laptop, a replaced TV)."""
    current = account(request)
    if user_id == current["user"]["id"]: raise HTTPException(400, "Use Account settings to sign out your other browsers")
    async with AsyncSessionLocal() as db:
        if not await db.get(User, user_id): raise HTTPException(404, "User not found")
        result = await db.execute(delete(UserSession).where(UserSession.user_id == user_id))
        await db.commit()
    return {"ended": result.rowcount or 0}


@router.post("/users/{user_id}/reset-password")
async def reset_password(user_id: str, request: Request):
    current = account(request)
    if user_id == current["user"]["id"]: raise HTTPException(400, "Use Account settings to change your own password")
    temporary = secrets.token_urlsafe(16)
    async with AsyncSessionLocal() as db:
        user = await db.get(User, user_id)
        if not user: raise HTTPException(404, "User not found")
        user.password_hash = await asyncio.to_thread(hash_password, temporary)
        user.must_change_password = True
        await db.execute(delete(UserSession).where(UserSession.user_id == user_id))
        await db.commit()
    return {"temporary_password":temporary}
