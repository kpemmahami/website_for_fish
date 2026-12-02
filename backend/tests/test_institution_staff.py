from .test_api import client
from .test_account_access import PERMANENT_PASSWORD, complete_initial_password, login, register_institution
from .test_foundation import signup
from app.lending import LoanApplication
from app.main import SessionLocal


def test_institution_staff_lifecycle():
    owner, registration = register_institution('staff-owner@example.com', {
        'name': 'Staff Test Bank', 'institution_type': 'bank', 'account_number': 'STAFF-TEST',
    })
    institution_id = registration.json()['id']
    root = f'/finance/institutions/{institution_id}/staff'
    staff_email = 'new-bank-staff@example.com'
    payload = {'email': staff_email, 'full_name': 'Ali', 'role': 'loan_officer',
               'phone_number': '+233545550173', 'password': 'fictional-staff-temp-123'}
    existing = signup('existing-bank-staff@example.com')
    assert client.post(root, json=payload).status_code == 401
    assert client.post(root, json=payload, headers=existing).status_code == 404
    assert client.post(root, json={**payload, 'role': 'owner'}, headers=owner).status_code == 422
    assert client.post(root+'/invitations', json=payload, headers=owner).status_code == 405
    for action in ('preview', 'activate'):
        assert client.post('/auth/institution/staff-invitations/'+action, json={'token': 'A' * 43}).status_code == 404
    created = client.post(root, json=payload, headers=owner)
    assert created.status_code == 201, created.text
    staff_id = created.json()['user_id']
    assert client.post(root, json=payload, headers=owner).status_code == 409
    assert payload['password'] not in client.get(root, headers=owner).text
    staff = complete_initial_password(staff_email, payload['password'])
    assert client.get('/finance/institutions/mine', headers=staff).json()[0]['role'] == 'loan_officer'
    assert client.get(f'/finance/institutions/{institution_id}/applications', headers=staff).status_code == 200
    farm = client.post('/farms',json={
        'name':'Staff Role Farm','region':'Northern','district':'Tamale','farm_type':'pond','species':'Tilapia',
    },headers=existing).json()
    with SessionLocal.begin() as db:
        application = LoanApplication(
            farm_id=farm['id'], institution_id=institution_id, requested_pesewas=15000,
            term_months=6, purpose='Staff role approval test', report_snapshot_json='{}',
        )
        db.add(application)
        db.flush()
        application_id = application.id
    decision = {'decision':'approved','rationale':'Review permission check', 'approved_ghs':100}
    appraisal = f'/finance/institutions/{institution_id}/applications/{application_id}/appraise'
    assert client.post(appraisal,json=decision,headers=staff).status_code == 404
    assert client.post(appraisal,json={'decision':'more_information','rationale':'Please provide more evidence'},headers=staff).status_code == 200
    assert client.patch(root+f'/{staff_id}',json={'role':'credit_manager'},headers=staff).status_code == 404
    assert client.patch(root+f'/{staff_id}',json={'role':'credit_manager'},headers=owner).status_code == 200
    assert client.post(appraisal,json=decision,headers=staff).status_code == 200
    owner_id = client.get('/auth/me',headers=owner).json()['id']
    assert client.patch(root+f'/{owner_id}',json={'status':'removed'},headers=owner).status_code == 403
    assert client.patch(root+f'/{staff_id}',json={'status':'suspended'},headers=owner).status_code == 200
    assert client.get(f'/finance/institutions/{institution_id}/applications',headers=staff).status_code == 403
    assert client.post('/auth/institution/login', json={'email': staff_email, 'password': PERMANENT_PASSWORD}).status_code == 403
    assert client.patch(root+f'/{staff_id}',json={'status':'active'},headers=owner).status_code == 200
    assert client.get(f'/finance/institutions/{institution_id}/applications',headers=staff).status_code == 401
    resumed = client.post('/auth/institution/login', json={'email': staff_email, 'password': PERMANENT_PASSWORD})
    staff = {'Authorization': f"Bearer {resumed.json()['access_token']}"}
    assert client.get(f'/finance/institutions/{institution_id}/applications',headers=staff).status_code == 200

    existing_payload = {**payload, 'email': 'existing-bank-staff@example.com', 'role': 'viewer'}
    assert client.post(root, json=existing_payload, headers=owner).status_code == 409
    assert client.get('/finance/institutions/mine', headers=existing).json() == []
    assert client.get(root, headers=owner).json()['activity']
    assert client.get('/auth/me', headers=login('farmer', 'existing-bank-staff@example.com')).status_code == 200


def test_branch_directory_preserves_tenant_boundaries():
    owner, registration = register_institution('branch-owner@example.com', {
        'name': 'Branch Test Bank', 'institution_type': 'bank', 'account_number': 'BRANCH-TEST',
    })
    other, other_registration = register_institution('other-branch-owner@example.com', {
        'name': 'Other Branch Test Bank', 'institution_type': 'bank', 'account_number': 'BRANCH-OTHER',
    })
    institution_id = registration.json()['id']
    other_id = other_registration.json()['id']
    root = f'/finance/institutions/{institution_id}/branches'
    other_root = f'/finance/institutions/{other_id}/branches'
    payload = {'code': 'n-01', 'name': 'Northern branch', 'address': 'Tamale, Ghana'}
    assert client.post(root, json=payload, headers=other).status_code == 404
    created = client.post(root, json=payload, headers=owner)
    assert created.status_code == 201, created.text
    branch = created.json()
    assert branch['code'] == 'N-01'
    assert client.post(root, json={**payload, 'code': 'N-01'}, headers=owner).status_code == 409
    assert client.post(other_root, json=payload, headers=other).status_code == 201
    edited = {'name': branch['name'], 'address': 'Tamale Central, Ghana', 'active': False}
    assert client.patch(other_root+'/'+str(branch['id']), json=edited, headers=other).status_code == 404
    assert client.patch(root+'/'+str(branch['id']), json=edited, headers=owner).status_code == 200
    assert client.get(root, headers=other).status_code == 404
    assert client.get(root, headers=owner).json() == [{**branch, **edited}]
