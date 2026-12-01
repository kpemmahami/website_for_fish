"""Email-based password recovery for the three sign-in portals."""
import hmac
import json
import logging
import os
from datetime import datetime, timedelta, timezone
from typing import Literal
from urllib.parse import urlencode, urlsplit
from urllib.request import Request, urlopen

import jwt
from fastapi import BackgroundTasks, HTTPException
from pydantic import BaseModel, EmailStr, Field
from sqlalchemy import or_, select, update

from .development import DEVELOPMENT_ACCOUNTS, enabled, seeded_account
from .main import DATABASE_URL, SECRET_KEY, CurrentUser, Db, User, app, audit, password_binding, password_hash

log = logging.getLogger(__name__)
PORTALS = {'farmer': ('farmer', 'legacy', 'pending_farmer', 'farm_staff'), 'institution': ('institution', 'legacy'), 'admin': ('admin',)}
PURPOSE = 'password_recovery'
VERIFIED_SETUP_PURPOSE = 'verified_institution_setup'
GENERIC_RESPONSE = {'message': 'If the email is eligible for recovery, you will receive a password reset link.'}


class RecoveryRequest(BaseModel):
    email: EmailStr
    portal: Literal['farmer', 'institution', 'admin']


class RecoveryReset(BaseModel):
    token: str = Field(min_length=1, max_length=2048)
    password: str = Field(min_length=8, max_length=128)


class VerifiedSetupRequest(BaseModel):
    independently_verified_email: Literal[True]
    reason: str = Field(min_length=1, max_length=500)


def recovery_mail_settings():
    key = os.getenv('AQUAFARM_RECOVERY_RESEND_API_KEY')
    sender = os.getenv('AQUAFARM_RECOVERY_FROM')
    try:
        origin = urlsplit(os.getenv('AQUAFARM_RECOVERY_ORIGIN', ''))
    except ValueError:
        return None
    if not key or not sender or origin.scheme != 'https' or not origin.hostname:
        return None
    if origin.username or origin.password or origin.query or origin.fragment or origin.path not in ('', '/'):
        return None
    return key, sender, f'{origin.scheme}://{origin.netloc}'


def send_recovery_email(settings, email: str, token: str, portal: str) -> None:
    fragment = urlencode({'password-reset': token, 'portal': portal})
    send_account_email(settings, email, 'Reset your AquaFarm Manager Ghana password',
                       'Open this link to reset your password within 15 minutes:', fragment)


def send_account_email(settings, email: str, subject: str, instruction: str, fragment: str) -> bool:
    key, sender, origin = settings
    request = Request('https://api.resend.com/emails', method='POST', headers={
        'Authorization': f'Bearer {key}', 'Content-Type': 'application/json',
        'User-Agent': 'AquaFarm-Password-Recovery/1.0',
    }, data=json.dumps({
        'from': sender, 'to': [email], 'subject': subject,
        'text': (
            f'{instruction}\n{origin}/#{fragment}\n\n'
            'If you did not request this, ignore this email.'
        ),
    }).encode())
    try:
        with urlopen(request, timeout=10):
            pass
    except (OSError, ValueError):
        log.warning('Account security email delivery failed')
        return False
    return True


def verified_setup_eligibility(account_id: int):
    from .lending import Institution, InstitutionMember

    membership = select(InstitutionMember.id).join(Institution, Institution.id == InstitutionMember.institution_id).where(
        InstitutionMember.user_id == account_id, InstitutionMember.status == 'active', Institution.status == 'verified',
    ).exists()
    return (User.account_type == 'institution', User.initial_password_required.is_(True),
            User.phone_verified_at.is_not(None), membership)


@app.post('/admin/accounts/{account_id}/verified-setup', status_code=202)
def send_verified_institution_setup(account_id: int, data: VerifiedSetupRequest, actor: CurrentUser, db: Db):
    from .administration import require_platform_owner

    require_platform_owner(actor, db)
    reason = data.reason.strip()
    if not reason:
        raise HTTPException(422, 'Record how the saved email address was independently verified')
    account = db.scalar(select(User).where(User.id == account_id, User.is_suspended.is_(False),
        *verified_setup_eligibility(account_id)).with_for_update())
    if account is None:
        raise HTTPException(409, 'Email setup requires an approved institution membership and an already verified phone')
    settings = recovery_mail_settings()
    if settings is None:
        raise HTTPException(503, 'Activation email is unavailable')
    now = datetime.now(timezone.utc).replace(microsecond=0)
    if account.recovery_requested_at and account.recovery_requested_at.replace(tzinfo=timezone.utc) > now - timedelta(minutes=5):
        raise HTTPException(429, 'Wait five minutes before sending another setup or recovery request')
    account.recovery_requested_at = now
    token = jwt.encode({'sub': str(account.id), 'purpose': VERIFIED_SETUP_PURPOSE,
                        'binding': password_binding(account, VERIFIED_SETUP_PURPOSE),
                        'iat': now, 'exp': now + timedelta(minutes=15)}, SECRET_KEY, algorithm='HS256')
    if not send_account_email(settings, account.email, 'Set your AquaFarm institution password',
                              'Open this one-time link to set your password within 15 minutes:',
                              urlencode({'password-reset': token, 'portal': 'institution'})):
        raise HTTPException(503, 'Activation email could not be sent')
    audit(db, actor, 'send_verified_setup_email', 'ordinary_account', account.id, json.dumps({'reason': reason}))
    db.commit()
    return {'message': 'Activation email accepted for delivery. Sign-in MFA is still required.'}


@app.post('/auth/password-recovery/request', status_code=202)
def request_recovery(data: RecoveryRequest, db: Db, background: BackgroundTasks):
    settings = recovery_mail_settings()
    if settings is None:
        raise HTTPException(503, 'Password recovery email is unavailable. Contact support.')
    email = str(data.email).lower()
    user = db.scalar(select(User).where(
        User.email == email, User.account_type.in_(PORTALS[data.portal]), User.is_suspended.is_(False),
    ))
    if user is None or (
        email in DEVELOPMENT_ACCOUNTS.values() and seeded_account(db, user.id) and not enabled(DATABASE_URL)
    ):
        return GENERIC_RESPONSE
    now = datetime.now(timezone.utc).replace(microsecond=0)
    reserved = db.execute(update(User).where(
        User.id == user.id,
        User.is_suspended.is_(False),
        User.session_generation == user.session_generation,
        or_(User.recovery_requested_at.is_(None), User.recovery_requested_at <= now - timedelta(minutes=5)),
    ).values(recovery_requested_at=now).execution_options(synchronize_session=False))
    if reserved.rowcount == 1:
        token = jwt.encode({
            'sub': str(user.id), 'purpose': PURPOSE, 'binding': password_binding(user, PURPOSE),
            'iat': now, 'exp': now + timedelta(minutes=15),
        }, SECRET_KEY, algorithm='HS256')
        db.commit()
        background.add_task(send_recovery_email, settings, email, token, data.portal)
    return GENERIC_RESPONSE


@app.post('/auth/password-recovery/reset')
def reset_password(data: RecoveryReset, db: Db):
    invalid = HTTPException(400, 'This password reset link is invalid or expired.')
    try:
        payload = jwt.decode(data.token, SECRET_KEY, algorithms=['HS256'],
                             options={'require': ['iat', 'exp', 'sub', 'purpose', 'binding']})
        user_id = int(payload['sub'])
        purpose = payload['purpose']
        if purpose not in (PURPOSE, VERIFIED_SETUP_PURPOSE) or not isinstance(payload['binding'], str):
            raise invalid
    except (jwt.InvalidTokenError, ValueError, TypeError):
        raise invalid from None
    user = db.get(User, user_id)
    if user is None or user.is_suspended or user.recovery_requested_at is None or not hmac.compare_digest(
        payload['binding'], password_binding(user, purpose),
    ):
        raise invalid
    filters = []
    values = {}
    if purpose == VERIFIED_SETUP_PURPOSE:
        filters = verified_setup_eligibility(user_id)
        values = {'initial_password_required': False}
    requested_at = user.recovery_requested_at
    if int(requested_at.replace(tzinfo=timezone.utc).timestamp()) != payload['iat']:
        raise invalid
    if (user.is_platform_admin or purpose == VERIFIED_SETUP_PURPOSE) and len(data.password) < 12:
        raise HTTPException(422, 'Use at least 12 characters for this password.')
    changed = db.execute(update(User).where(
        User.id == user_id, User.password_hash == user.password_hash,
        User.is_suspended.is_(False), User.session_generation == user.session_generation,
        User.recovery_requested_at == requested_at, *filters,
    ).values(
        password_hash=password_hash.hash(data.password),
        password_reset_at=datetime.now(timezone.utc),
        recovery_requested_at=None, **values,
    ).execution_options(synchronize_session=False))
    if changed.rowcount != 1:
        raise invalid
    if purpose == VERIFIED_SETUP_PURPOSE:
        audit(db, user, 'complete_verified_setup', 'ordinary_account', user_id)
    else:
        audit(db, user, 'reset_password', 'user', user_id)
    db.commit()
    return {'message': 'Password updated. Sign in with your new password.'}
