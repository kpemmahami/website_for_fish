"""Bound institution password attempts across API workers."""
import hashlib
import hmac
from time import time

from fastapi import HTTPException, Request
from sqlalchemy import Integer, String, delete
from sqlalchemy.dialects.postgresql import insert as postgres_insert
from sqlalchemy.dialects.sqlite import insert as sqlite_insert
from sqlalchemy.orm import Mapped, mapped_column

from .main import SECRET_KEY, Base

WINDOW_SECONDS = 60


class InstitutionAuthAttempt(Base):
    __tablename__ = 'institution_auth_attempts'
    key: Mapped[str] = mapped_column(String(64), primary_key=True)
    window: Mapped[int] = mapped_column(Integer, index=True)
    attempts: Mapped[int] = mapped_column(Integer)


def limit_institution_attempt(db, request: Request, operation: str, identifier: str):
    timestamp = int(time())
    window = timestamp // WINDOW_SECONDS
    address = request.client.host if request.client is not None else 'unknown'
    table = InstitutionAuthAttempt.__table__
    insert = postgres_insert if db.get_bind().dialect.name == 'postgresql' else sqlite_insert
    db.execute(delete(table).where(table.c.window < window))
    # Reserve the source slot first so one caller cannot fill the table with arbitrary identifiers.
    for suffix, limit in (('', 120), (identifier, 12)):
        key = hmac.new(SECRET_KEY.encode(), f'{window}:{operation}:{address}:{suffix}'.encode(),
                       hashlib.sha256).hexdigest()
        attempt = insert(table).values(key=key, window=window, attempts=1)
        reserved = db.scalar(attempt.on_conflict_do_update(
            index_elements=[table.c.key], set_={'attempts': table.c.attempts + 1},
            where=table.c.attempts < limit,
        ).returning(table.c.attempts))
        if reserved is None:
            db.commit()
            raise HTTPException(429, 'Too many attempts. Try again shortly.',
                                headers={'Retry-After': str(WINDOW_SECONDS - timestamp % WINDOW_SECONDS)})
    db.commit()
