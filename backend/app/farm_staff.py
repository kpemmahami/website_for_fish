"""Farm staff accounts, permissions, and legacy unit assignments."""
import json
import uuid
from datetime import datetime
from typing import Literal

from fastapi import HTTPException, Query
from pydantic import BaseModel, ConfigDict, EmailStr, Field, model_validator
from sqlalchemy import Boolean, ForeignKey, Index, JSON, false, select
from sqlalchemy.exc import IntegrityError
from sqlalchemy.orm import Mapped, mapped_column

from .main import (AuditLog, Base, CurrentUser, Db, Farm, PhoneNumber, ProductionUnit, Register,
                   User, app, assign_phone_number, audit, duplicate_email, duplicate_phone_claim,
                   new_user, owned_farm)
from .feeding import FeedLedger, FeedProduct
from .operations import StockingCycle


Permission = Literal['feeding', 'production', 'processing', 'inventory', 'finance', 'supervisor']


class FarmStaffMember(Base):
    __tablename__ = 'farm_staff_members'
    user_id: Mapped[int] = mapped_column(ForeignKey('users.id'), primary_key=True)
    farm_id: Mapped[int] = mapped_column(ForeignKey('farms.id'), index=True)
    permissions: Mapped[list[str]] = mapped_column(JSON)
    is_active: Mapped[bool] = mapped_column(Boolean)


class StaffPermissions(BaseModel):
    model_config = ConfigDict(extra='forbid')
    permissions: set[Permission] = Field(min_length=1)

    @model_validator(mode='after')
    def supervisor_is_separate(self):
        if 'supervisor' in self.permissions and len(self.permissions) != 1:
            raise ValueError('Select Supervisor on its own')
        return self


class StaffAccountIn(Register, StaffPermissions):
    phone_number: PhoneNumber
    password: str = Field(min_length=12, max_length=128, repr=False)


class StaffStatusIn(BaseModel):
    model_config = ConfigDict(extra='forbid')
    is_active: bool


def active_staff(db, user, farm_id=None):
    if user.account_type != 'farm_staff':
        return None
    member = db.get(FarmStaffMember, user.id)
    if member is None or not member.is_active or (farm_id is not None and member.farm_id != farm_id):
        return None
    farm = db.get(Farm, member.farm_id)
    return member if farm is not None and farm.archived_at is None else None


def staff_can(db, user, farm_id, permission, *, read=False):
    member = active_staff(db, user, farm_id)
    return member is not None and (permission in member.permissions or read and 'supervisor' in member.permissions)


def staff_evidence_scope(db, user, farm_id, activity):
    activities = {
        'inventory': {'feed_delivery', 'feed_stock_count'},
        'production': {'stocking', 'mortality', 'growth', 'water_quality', 'fish_transfer', 'harvest', 'treatment', 'inspection'},
    }
    if any(activity in names and staff_can(db, user, farm_id, permission) for permission, names in activities.items()):
        return db.get(Farm, farm_id)
    raise HTTPException(404, 'Farm not found')


# Explicitly delegate existing farm endpoints. Owner-only operations have no entry.
STAFF_FARM_ROUTES = {
    'production': frozenset('create_cycle list_cycles update_harvest_plan close_cycle record_mortality list_mortality '
                            'record_sample list_samples get_population record_water list_water create_fish_transfer '
                            'list_fish_transfers create_treatment list_treatments create_inspection list_inspections '
                            'create_harvest list_harvests cycle_dashboard'.split()),
    'inventory': frozenset('create_feed list_feeds receive_feed feed_ledger reconcile_feed_stock feed_reconciliations feed_forecast'.split()),
    'finance': frozenset('list_expenses record_expense record_supplier_payment download_receipt cash_activity cash_export'.split()),
}


def can_access_farm_route(db, user, farm_id):
    member = active_staff(db, user, farm_id)
    if member is None:
        return False
    endpoint, method = db.info.get('farm_staff_route', (None, None))
    if endpoint == 'get_farm':
        return True
    if endpoint == 'list_units':
        return bool(set(member.permissions) & {'production', 'inventory', 'supervisor'})
    return any(endpoint in routes and (permission in member.permissions or method == 'GET' and 'supervisor' in member.permissions)
               for permission, routes in STAFF_FARM_ROUTES.items())


def staff_view(member, account):
    return {'user_id': account.id, 'full_name': account.full_name, 'email': account.email,
            'phone_number': account.phone_number, 'permissions': member.permissions, 'is_active': member.is_active}


def staff_manager(farm_id, user, db):
    farm = db.get(Farm, farm_id)
    if farm is None or farm.archived_at is not None:
        raise HTTPException(404, 'Farm not found')
    if farm.owner_id == user.id:
        return True
    if staff_can(db, user, farm_id, 'supervisor'):
        return False
    raise HTTPException(404, 'Farm not found')


@app.get('/farms/{farm_id}/staff-members')
def list_staff_members(farm_id: int, user: CurrentUser, db: Db):
    owner = staff_manager(farm_id, user, db)
    members = db.execute(select(FarmStaffMember, User).join(User, User.id == FarmStaffMember.user_id)
                         .where(FarmStaffMember.farm_id == farm_id).order_by(User.full_name, User.id))
    return {'can_create': owner, 'items': [staff_view(member, account) for member, account in members]}


@app.post('/farms/{farm_id}/staff-members', status_code=201)
def create_staff_member(farm_id: int, data: StaffAccountIn, user: CurrentUser, db: Db):
    if not staff_manager(farm_id, user, db):
        raise HTTPException(403, 'Only the farm owner can create staff accounts')
    account = new_user(data, 'farm_staff')
    try:
        assign_phone_number(db, account, data.phone_number)
        db.add(account)
        db.flush()
        member = FarmStaffMember(user_id=account.id, farm_id=farm_id, permissions=sorted(data.permissions), is_active=True)
        db.add(member)
        audit(db, user, 'create_staff', 'farm_staff', farm_id,
              json.dumps({'user_id': account.id, 'permissions': member.permissions}))
        db.commit()
    except IntegrityError as error:
        db.rollback()
        if duplicate_email(error):
            raise HTTPException(409, 'This email is already assigned to an account') from None
        if duplicate_phone_claim(error):
            raise HTTPException(409, 'This phone number is already assigned to an account') from None
        raise
    return staff_view(member, account)


def locked_staff_member(farm_id, staff_user_id, db):
    member = db.scalar(select(FarmStaffMember).where(FarmStaffMember.user_id == staff_user_id,
                       FarmStaffMember.farm_id == farm_id).with_for_update())
    if member is None:
        raise HTTPException(404, 'Staff member not found')
    return member


@app.put('/farms/{farm_id}/staff-members/{staff_user_id}/permissions')
def update_staff_permissions(farm_id: int, staff_user_id: int, data: StaffPermissions, user: CurrentUser, db: Db):
    if not staff_manager(farm_id, user, db):
        raise HTTPException(403, 'Only the farm owner can change staff permissions')
    member = locked_staff_member(farm_id, staff_user_id, db)
    member.permissions = sorted(data.permissions)
    audit(db, user, 'update_staff_permissions', 'farm_staff', farm_id,
          json.dumps({'user_id': staff_user_id, 'permissions': member.permissions}))
    db.commit()
    return staff_view(member, db.get(User, staff_user_id))


@app.patch('/farms/{farm_id}/staff-members/{staff_user_id}/status')
def update_staff_status(farm_id: int, staff_user_id: int, data: StaffStatusIn, user: CurrentUser, db: Db):
    owner = staff_manager(farm_id, user, db)
    member = locked_staff_member(farm_id, staff_user_id, db)
    if not owner and 'supervisor' in member.permissions:
        raise HTTPException(403, 'Only the farm owner can change a supervisor’s status')
    account = db.get(User, staff_user_id)
    if member.is_active != data.is_active:
        member.is_active = data.is_active
        account.session_generation = uuid.uuid4().hex
        audit(db, user, 'activate_staff' if data.is_active else 'deactivate_staff', 'farm_staff', farm_id,
              json.dumps({'user_id': staff_user_id}))
        db.commit()
    return staff_view(member, account)


class FarmStaffUnitAccess(Base):
    __tablename__ = 'farm_staff_unit_access'
    __table_args__ = (Index('ix_farm_staff_unit_access_user_id', 'user_id'),)
    unit_id: Mapped[int] = mapped_column(ForeignKey('production_units.id'), primary_key=True)
    user_id: Mapped[int] = mapped_column(ForeignKey('users.id'), primary_key=True)
    is_active: Mapped[bool] = mapped_column(Boolean)
    can_record_feeding: Mapped[bool] = mapped_column(Boolean, server_default=false())


class UnitAccessGrant(BaseModel):
    model_config = ConfigDict(extra='forbid')
    email: EmailStr
    can_record_feeding: bool = False


def feeding_write_scope(farm_id: int, unit_id: int, user: User, db: Db):
    farm = db.scalar(select(Farm).join(ProductionUnit, ProductionUnit.farm_id == Farm.id).where(
        Farm.id == farm_id, Farm.archived_at.is_(None), ProductionUnit.id == unit_id,
        ProductionUnit.is_active.is_(True),
    ))
    if farm is None:
        raise HTTPException(404, 'Production unit not found')
    if farm.owner_id == user.id:
        return farm, False
    if staff_can(db, user, farm_id, 'feeding'):
        return farm, True
    assignment = db.scalar(select(FarmStaffUnitAccess).where(
        FarmStaffUnitAccess.unit_id == unit_id, FarmStaffUnitAccess.user_id == user.id,
        FarmStaffUnitAccess.is_active.is_(True), FarmStaffUnitAccess.can_record_feeding.is_(True),
    ).with_for_update())
    if assignment is None:
        raise HTTPException(404, 'Production unit not found')
    return farm, True


@app.get('/farms/{farm_id}/staff-unit-access/activity')
def staff_unit_activity(farm_id: int, user: CurrentUser, db: Db, offset: int = Query(0, ge=0)):
    owned_farm(farm_id, user, db)
    rows = db.execute(select(AuditLog, User.full_name).join(User, User.id == AuditLog.actor_id).where(
        AuditLog.entity_type == 'farm_staff', AuditLog.entity_id == farm_id,
        AuditLog.action.in_(('grant_unit_view', 'revoke_unit_view')),
    ).order_by(AuditLog.id.desc()).offset(offset).limit(26)).all()
    items = []
    for event, actor_name in rows[:25]:
        details = json.loads(event.details)
        items.append({'id': event.id, 'action': event.action, 'created_at': event.created_at,
                      'unit_id': details['unit_id'], 'user_id': details['user_id'], 'actor_name': actor_name})
    return {'items': items, 'has_more': len(rows) > 25}


@app.get('/farms/{farm_id}/staff-unit-access')
def list_staff_unit_access(farm_id: int, user: CurrentUser, db: Db):
    owned_farm(farm_id, user, db)
    rows = db.execute(select(
        FarmStaffUnitAccess.user_id, FarmStaffUnitAccess.unit_id, FarmStaffUnitAccess.is_active,
        FarmStaffUnitAccess.can_record_feeding,
        User.full_name, User.email, ProductionUnit.name.label('unit_name'),
    ).join(User, User.id == FarmStaffUnitAccess.user_id)
     .join(ProductionUnit, ProductionUnit.id == FarmStaffUnitAccess.unit_id)
     .where(ProductionUnit.farm_id == farm_id)
     .order_by(User.full_name, ProductionUnit.name, ProductionUnit.id))
    return [dict(row._mapping) for row in rows]


@app.post('/farms/{farm_id}/units/{unit_id}/staff-access', status_code=201)
def grant_unit_access(farm_id: int, unit_id: int, data: UnitAccessGrant, user: CurrentUser, db: Db):
    owned_farm(farm_id, user, db)
    unit = db.scalar(select(ProductionUnit.id).where(
        ProductionUnit.id == unit_id, ProductionUnit.farm_id == farm_id, ProductionUnit.is_active.is_(True),
    ))
    if unit is None:
        raise HTTPException(404, 'Production unit not found')
    target = db.scalar(select(User).where(
        User.email == str(data.email).lower(), User.account_type.in_(('farmer', 'legacy')),
        User.is_suspended.is_(False),
    ))
    if target is None or target.id == user.id:
        raise HTTPException(404, 'Eligible staff account not found')
    access = db.get(FarmStaffUnitAccess, (unit_id, target.id))
    if access and access.is_active and access.can_record_feeding == data.can_record_feeding:
        raise HTTPException(409, 'This user already has access to the unit')
    if access is None:
        db.add(FarmStaffUnitAccess(
            unit_id=unit_id, user_id=target.id, is_active=True, can_record_feeding=data.can_record_feeding,
        ))
    else:
        access.is_active = True
        access.can_record_feeding = data.can_record_feeding
    audit(db, user, 'grant_unit_view', 'farm_staff', farm_id,
          json.dumps({'unit_id': unit_id, 'user_id': target.id, 'can_record_feeding': data.can_record_feeding}))
    try:
        db.commit()
    except IntegrityError:
        db.rollback()
        raise HTTPException(409, 'The unit assignment changed. Refresh and try again.') from None
    return {'user_id': target.id, 'unit_id': unit_id}


@app.delete('/farms/{farm_id}/units/{unit_id}/staff-access/{staff_user_id}', status_code=204)
def revoke_unit_access(farm_id: int, unit_id: int, staff_user_id: int, user: CurrentUser, db: Db):
    owned_farm(farm_id, user, db)
    access = db.scalar(select(FarmStaffUnitAccess).join(ProductionUnit).where(
        ProductionUnit.farm_id == farm_id, FarmStaffUnitAccess.unit_id == unit_id,
        FarmStaffUnitAccess.user_id == staff_user_id, FarmStaffUnitAccess.is_active.is_(True),
    ).with_for_update())
    if access is None:
        raise HTTPException(404, 'Active unit assignment not found')
    access.is_active = False
    audit(db, user, 'revoke_unit_view', 'farm_staff', farm_id,
          json.dumps({'unit_id': unit_id, 'user_id': staff_user_id}))
    db.commit()


@app.get('/staff/assigned-units')
def assigned_units(user: CurrentUser, db: Db):
    member = active_staff(db, user)
    if member is not None:
        if not set(member.permissions) & {'feeding', 'supervisor'}:
            return []
        farm = db.get(Farm, member.farm_id)
        units = db.scalars(select(ProductionUnit).where(ProductionUnit.farm_id == farm.id,
                           ProductionUnit.is_active.is_(True)).order_by(ProductionUnit.name, ProductionUnit.id))
        return [{'farm_id': farm.id, 'farm_name': farm.name, 'unit_id': unit.id, 'unit_name': unit.name,
                 'unit_type': unit.unit_type, 'can_record_feeding': 'feeding' in member.permissions} for unit in units]
    rows = db.execute(select(
        Farm.id.label('farm_id'), Farm.name.label('farm_name'), ProductionUnit.id.label('unit_id'),
        ProductionUnit.name.label('unit_name'), ProductionUnit.unit_type,
        FarmStaffUnitAccess.can_record_feeding,
    ).join(ProductionUnit, ProductionUnit.farm_id == Farm.id)
     .join(FarmStaffUnitAccess, FarmStaffUnitAccess.unit_id == ProductionUnit.id)
     .where(FarmStaffUnitAccess.user_id == user.id, FarmStaffUnitAccess.is_active.is_(True),
            Farm.archived_at.is_(None), ProductionUnit.is_active.is_(True))
     .order_by(Farm.name, ProductionUnit.name, ProductionUnit.id))
    return [dict(row._mapping) for row in rows]


@app.get('/staff/assigned-units/{unit_id}/feeding')
def assigned_feeding_history(unit_id: int, user: CurrentUser, db: Db, offset: int = Query(0, ge=0)):
    assignment = select(FarmStaffUnitAccess.unit_id).join(ProductionUnit).join(Farm).where(
        FarmStaffUnitAccess.user_id == user.id, FarmStaffUnitAccess.unit_id == unit_id,
        FarmStaffUnitAccess.is_active.is_(True), ProductionUnit.is_active.is_(True), Farm.archived_at.is_(None),
    )
    member = active_staff(db, user)
    if member is not None:
        assignment = select(ProductionUnit.id).where(ProductionUnit.id == unit_id,
                            ProductionUnit.farm_id == member.farm_id, ProductionUnit.is_active.is_(True))
        if not set(member.permissions) & {'feeding', 'supervisor'}:
            raise HTTPException(404, 'Assigned unit not found')
    if db.scalar(assignment) is None:
        raise HTTPException(404, 'Assigned unit not found')
    rows = db.execute(select(
        FeedLedger.id, FeedLedger.occurred_on, FeedLedger.session_number, StockingCycle.species,
        FeedProduct.name.label('feed_name'), (-FeedLedger.quantity_delta_kg).label('quantity_kg'),
    ).join(StockingCycle, StockingCycle.id == FeedLedger.cycle_id)
     .join(FeedProduct, FeedProduct.id == FeedLedger.feed_id)
     .where(StockingCycle.unit_id.in_(assignment), FeedLedger.event_type == 'feeding')
     .order_by(FeedLedger.occurred_on.desc(), FeedLedger.id.desc()).offset(offset).limit(26)).all()
    return {'items': [dict(row._mapping) for row in rows[:25]], 'has_more': len(rows) > 25}


@app.get('/farms/{farm_id}/units/{unit_id}/staff-feeding-options')
def staff_feeding_options(farm_id: int, unit_id: int, user: CurrentUser, db: Db):
    from .feeding_sessions import GHANA, daily_summary

    farm, _ = feeding_write_scope(farm_id, unit_id, user, db)
    unit = db.get(ProductionUnit, unit_id)
    cycles = db.scalars(select(StockingCycle)
     .where(StockingCycle.unit_id == unit_id, StockingCycle.closed_at.is_(None))
     .order_by(StockingCycle.stocked_on.desc(), StockingCycle.id.desc()))
    products = db.execute(select(FeedProduct.id, FeedProduct.name)
                          .where(FeedProduct.farm_id == farm_id)
                          .order_by(FeedProduct.name, FeedProduct.id))
    clock = datetime.now(GHANA)
    cycle_options = []
    for cycle in cycles:
        summary = daily_summary(db, cycle, clock.date(), clock)
        cycle_options.append({
            'id': cycle.id, 'species': cycle.species, 'stocked_on': cycle.stocked_on,
            'feeding_date': summary['date'], 'schedule_id': summary['schedule_id'],
            'recommendation_id': summary['recommendation_id'],
            'sessions': [
                {key: session[key] for key in ('number', 'name', 'scheduled_time', 'deadline', 'status')}
                for session in summary['sessions']
            ],
        })
    return {
        'location_configured': (
            (unit.latitude is not None or farm.latitude is not None)
            and (unit.longitude is not None or farm.longitude is not None)
        ),
        'cycles': cycle_options,
        'feeds': [dict(row._mapping) for row in products],
    }
