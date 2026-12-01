from datetime import date, datetime, timezone

from .test_api import client, next_test_phone
from .test_foundation import signup, upload_operation_evidence
from app.feeding import FeedLedger, FeedProduct
from app.feeding_sessions import OperationalFeedingSchedule
from app.main import SessionLocal
from app.operations import StockingCycle


def test_owner_creates_scoped_staff_and_supervisor_controls_account_status():
    owner = signup('managed-staff-owner@example.com')
    stranger = signup('managed-staff-other@example.com')
    farm_body = {'name': 'Managed Staff Farm', 'region': 'Northern', 'district': 'Tamale',
                 'farm_type': 'pond', 'species': 'Tilapia', 'latitude': 9.4, 'longitude': -0.8}
    farm_id = client.post('/farms', json=farm_body, headers=owner).json()['id']
    other_id = client.post('/farms', json=farm_body, headers=stranger).json()['id']
    path = f'/farms/{farm_id}'
    roster = f'{path}/staff-members'
    password = 'local-staff-example-123'

    def sign_in(identifier):
        return client.post('/auth/login', json={'email': identifier, 'password': password})

    def create(role):
        email = f'managed-staff-{role}@example.com'
        phone = next_test_phone()
        fields = {'email': email, 'phone_number': phone, 'full_name': f'Staff {role}',
                  'password': password, 'permissions': [role]}
        assert client.post(roster, json=fields, headers=stranger).status_code == 404
        result = client.post(roster, json=fields, headers=owner)
        assert result.status_code == 201, result.text
        assert 'password' not in result.json()
        assert client.post(roster, json={**fields, 'phone_number': next_test_phone()}, headers=owner).status_code == 409
        signed_in = sign_in(phone)
        assert signed_in.status_code == 200, signed_in.text
        return result.json()['user_id'], email, {'Authorization': f"Bearer {signed_in.json()['access_token']}"}

    supervisor_id, _, supervisor = create('supervisor')
    feeding_id, feeding_email, feeding = create('feeding')
    production_id, _, production = create('production')
    _, _, inventory = create('inventory')
    _, _, finance = create('finance')
    _, _, processing = create('processing')
    assert client.get('/auth/me', headers=feeding).json()['farm_staff_permissions'] == ['feeding']
    assert [row['id'] for row in client.get('/farms', headers=production).json()] == [farm_id]
    assert client.get(f'/farms/{other_id}', headers=supervisor).status_code == 404
    assert client.post('/farms', json=farm_body, headers=supervisor).status_code == 403

    unit = client.post(f'{path}/units', json={'name': 'Staff pond', 'unit_type': 'pond'}, headers=owner).json()
    assert client.get('/staff/assigned-units', headers=feeding).json()[0]['can_record_feeding'] is True
    assert client.get('/staff/assigned-units', headers=supervisor).json()[0]['can_record_feeding'] is False
    assert client.get('/staff/assigned-units', headers=production).json() == []
    assert client.get(f"{path}/units/{unit['id']}/staff-feeding-options", headers=feeding).status_code == 200
    assert client.get(f"{path}/units/{unit['id']}/staff-feeding-options", headers=production).status_code == 404
    assert client.get(f"{path}/units/{unit['id']}/cycles", headers=production).status_code == 200
    assert client.get(f"{path}/units/{unit['id']}/cycles", headers=feeding).status_code == 404
    assert client.post(f'{path}/units', json={'name': 'Denied', 'unit_type': 'pond'}, headers=supervisor).status_code == 404
    assert client.post(f'{path}/feeds', json={'name': 'New feed'}, headers=inventory).status_code == 201
    assert client.post(f'{path}/feeds', json={'name': 'Denied'}, headers=supervisor).status_code == 404
    assert client.get(f'{path}/expenses', headers=finance).status_code == 200
    assert client.get(f'{path}/expenses', headers=inventory).status_code == 404
    assert client.get(f'{path}/expenses', headers=supervisor).status_code == 200
    production_video = upload_operation_evidence(farm_id, unit, production, 'stocking')
    assert production_video.status_code == 201, production_video.text
    cycle_path = f"{path}/units/{unit['id']}/cycles"
    stock = {'species': 'Tilapia', 'stocked_count': 100, 'initial_average_weight_g': 10, 'stocked_on': date.today().isoformat()}
    assert client.post(cycle_path, json=stock, headers=supervisor, params={'evidence_id': production_video.json()['id']}).status_code == 404
    recorded = client.post(cycle_path, json=stock, headers=production, params={'evidence_id': production_video.json()['id']})
    assert recorded.status_code == 201, recorded.text
    cycle_id = recorded.json()['id']
    harvest_path = f'{path}/sales/harvests'
    harvest = {'cycle_id': cycle_id, 'harvested_on': date.today().isoformat(),
               'fish_count': 5, 'quantity_kg': 3, 'loss_kg': 0.5}
    harvest_video = upload_operation_evidence(farm_id, unit, production, 'harvest', cycle_id)
    assert harvest_video.status_code == 201, harvest_video.text
    proof = {'evidence_id': harvest_video.json()['id']}
    assert client.post(harvest_path, json=harvest, params=proof, headers=supervisor).status_code == 404
    assert client.post(harvest_path, json=harvest, params=proof, headers=inventory).status_code == 404
    saved_harvest = client.post(harvest_path, json=harvest, params=proof, headers=production)
    assert saved_harvest.status_code == 201, saved_harvest.text
    assert saved_harvest.json()['available_kg'] == 2.5
    assert client.get(harvest_path, headers=supervisor).json()[0]['id'] == saved_harvest.json()['id']
    assert client.get(f'/farms/{other_id}/sales/harvests', headers=production).status_code == 404
    assert client.post(harvest_path, json=harvest, params=proof, headers=production).status_code == 409
    assert client.get(f'{path}/evidence-review', headers=supervisor).status_code == 200
    assert client.get(f'{path}/evidence-review', headers=production).status_code == 404
    assert client.post(roster, json={'full_name': 'Bad password', 'email': 'invalid-staff@example.com',
                       'phone_number': next_test_phone(), 'password': 'redact-me', 'permissions': ['feeding']},
                       headers=owner).status_code == 422
    assert client.put('/processing/business', json={'name': 'Managed Processor', 'business_type': 'integrated'}, headers=owner).status_code == 200
    assert client.get('/processing/workspace', headers=processing).status_code == 200
    denied = client.get('/processing/workspace', headers=feeding)
    assert denied.status_code == 404

    assert not client.get(roster, headers=supervisor).json()['can_create']
    assert client.get(roster, headers=feeding).status_code == 404
    assert client.put(f'{roster}/{feeding_id}/permissions', json={'permissions': ['supervisor']}, headers=supervisor).status_code == 403
    assert client.patch(f'{roster}/{supervisor_id}/status', json={'is_active': False}, headers=supervisor).status_code == 403
    assert client.patch(f'/farms/{other_id}/staff-members/{feeding_id}/status', json={'is_active': False}, headers=supervisor).status_code == 404
    assert client.patch(f'{roster}/{feeding_id}/status', json={'is_active': False}, headers=supervisor).status_code == 200
    assert client.get('/auth/me', headers=feeding).status_code == 401
    assert sign_in(feeding_email).status_code == 401
    assert client.patch(f'{roster}/{feeding_id}/status', json={'is_active': True}, headers=supervisor).status_code == 200
    assert client.get('/auth/me', headers=feeding).status_code == 401
    assert sign_in(feeding_email).status_code == 200
    assert client.put(f'{roster}/{production_id}/permissions', json={'permissions': ['feeding']}, headers=owner).status_code == 200
    assert client.get(f"{path}/units/{unit['id']}/cycles", headers=production).status_code == 404


def test_unit_assignments_are_scoped_and_revocable():
    owner = signup('staff-scope-owner@example.com')
    email = 'staff-scope-viewer@example.com'
    staff = signup(email)
    farm = client.post('/farms', headers=owner, json={
        'name': 'Assignment Test Farm', 'region': 'Northern', 'district': 'Tamale',
        'farm_type': 'pond', 'species': 'Tilapia', 'latitude': 9.4, 'longitude': -0.8,
    })
    assert farm.status_code == 201
    farm_id = farm.json()['id']
    units = []
    unit_details = []
    for name in ('Granted pond', 'Private pond'):
        response = client.post(f'/farms/{farm_id}/units', headers=owner, json={'name': name, 'unit_type': 'pond'})
        assert response.status_code == 201
        units.append(response.json()['id'])
        unit_details.append(response.json())
    grant = f'/farms/{farm_id}/units/{units[0]}/staff-access'
    assert client.post(grant, headers=staff, json={'email': email}).status_code == 404
    assigned = client.post(grant, headers=owner, json={'email': email})
    assert assigned.status_code == 201
    assert client.post(grant, headers=owner, json={'email': email}).status_code == 409
    scoped = client.get('/staff/assigned-units', headers=staff).json()
    assert [unit['unit_id'] for unit in scoped] == [units[0]]
    assert client.get(f'/farms/{farm_id}/units', headers=staff).status_code == 404
    assert client.get(f'/farms/{farm_id}/staff-unit-access', headers=staff).status_code == 404
    with SessionLocal.begin() as db:
        feed = FeedProduct(farm_id=farm_id, name='Pellets')
        db.add(feed)
        db.flush()
        feed_id = feed.id
        db.add(FeedLedger(feed_id=feed.id, event_type='receipt', quantity_delta_kg=20, occurred_on=date.today()))
        cycle_ids = []
        for unit_id, amount in zip(units, (2, 7)):
            cycle = StockingCycle(unit_id=unit_id, species='Tilapia', stocked_count=100,
                                  initial_average_weight_g=10, stocked_on=date.today())
            db.add(cycle)
            db.flush()
            cycle_ids.append(cycle.id)
            db.add(FeedLedger(feed_id=feed.id, cycle_id=cycle.id, event_type='feeding',
                              quantity_delta_kg=-amount, cost_ghs=100, occurred_on=date.today()))
    feeding_path = f'/staff/assigned-units/{units[0]}/feeding'
    feeding = client.get(feeding_path, headers=staff)
    assert feeding.status_code == 200, feeding.text
    entries = feeding.json()['items']
    assert len(entries) == 1 and entries[0]['quantity_kg'] == 2
    assert 'cost_ghs' not in entries[0]
    assert client.get(f'/staff/assigned-units/{units[1]}/feeding', headers=staff).status_code == 404
    entry_path = f'/farms/{farm_id}/units/{units[0]}/cycles/{cycle_ids[0]}/feeding'
    data = {'feed_id': feed_id, 'quantity_kg': 1, 'fed_on': date.today().isoformat()}
    assert client.post(entry_path, headers=staff, params={'evidence_id': 1}, json=data).status_code == 404
    assert client.post(grant, headers=owner, json={'email': email, 'can_record_feeding': True}).status_code == 201
    options_path = f'/farms/{farm_id}/units/{units[0]}/staff-feeding-options'
    options = client.get(options_path, headers=staff).json()
    assert options['location_configured'] and options['feeds'] == [{'id': feed_id, 'name': 'Pellets'}]
    assert [cycle['id'] for cycle in options['cycles']] == [cycle_ids[0]]
    assert client.get(f'/farms/{farm_id}/units/{units[1]}/staff-feeding-options', headers=staff).status_code == 404
    assert client.post(f'/farms/{farm_id}/evidence-challenges', headers=staff,
                       json={'unit_id': units[1], 'activity_type': 'feeding'}).status_code == 404
    assert client.post(f'/farms/{farm_id}/evidence-challenges', headers=staff,
                       json={'unit_id': units[0], 'activity_type': 'stocking'}).status_code == 404
    owner_video = upload_operation_evidence(farm_id, unit_details[0], owner, 'feeding', cycle_ids[0])
    assert owner_video.status_code == 201, owner_video.text
    assert client.post(entry_path, headers=staff, params={'evidence_id': owner_video.json()['id']}, json=data).status_code == 422
    staff_video = upload_operation_evidence(farm_id, unit_details[0], staff, 'feeding', cycle_ids[0])
    assert staff_video.status_code == 201, staff_video.text
    entry = client.post(entry_path, headers=staff, params={'evidence_id': staff_video.json()['id']}, json=data)
    assert entry.status_code == 201, entry.text
    assert entry.json()['recorded_by'] == assigned.json()['user_id']
    with SessionLocal.begin() as db:
        schedule = OperationalFeedingSchedule(
            cycle_id=cycle_ids[0], effective_on=date.today(),
            windows_json='{"1":{"name":"Morning feed","start":"00:00","end":"23:59"}}',
        )
        db.add(schedule)
        db.flush()
        schedule_id = schedule.id
    cycle_options = client.get(options_path, headers=staff).json()['cycles'][0]
    assert cycle_options['schedule_id'] == schedule_id
    session, = cycle_options['sessions']
    assert session['number'] == 1 and session['name'] == 'Morning feed'
    assert 'entries' not in session
    scheduled_video = upload_operation_evidence(farm_id, unit_details[0], staff, 'feeding', cycle_ids[0])
    assert scheduled_video.status_code == 201, scheduled_video.text
    scheduled = client.post(entry_path, headers=staff, params={'evidence_id': scheduled_video.json()['id']}, json={
        **data, 'session_number': 1, 'schedule_id': schedule_id,
        'actual_fed_at': datetime.combine(date.today(), datetime.min.time(), timezone.utc).isoformat(),
    })
    assert scheduled.status_code == 201, scheduled.text
    assert scheduled.json()['recorded_by'] == assigned.json()['user_id']
    assert client.get(options_path, headers=staff).json()['cycles'][0]['sessions'][0]['status'] == 'recorded'
    assert client.delete(f"{grant}/{assigned.json()['user_id']}", headers=owner).status_code == 204
    assert client.get('/staff/assigned-units', headers=staff).json() == []
    assert client.get(feeding_path, headers=staff).status_code == 404
    assert client.get(options_path, headers=staff).status_code == 404
    history = client.get(f'/farms/{farm_id}/staff-unit-access', headers=owner).json()
    assert len(history) == 1 and history[0]['is_active'] is False
    activity_path = f'/farms/{farm_id}/staff-unit-access/activity'
    assert client.get(activity_path, headers=staff).status_code == 404
    activity = client.get(activity_path, headers=owner).json()
    assert [event['action'] for event in activity['items']] == ['revoke_unit_view', 'grant_unit_view', 'grant_unit_view']
    assert all(event['unit_id'] == units[0] for event in activity['items'])
