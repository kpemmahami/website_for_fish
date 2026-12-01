import {useEffect, useState, type FormEvent} from 'react';

export const staffPermissions = {
  feeding: 'Feeding records', production: 'Production', processing: 'Processing',
  inventory: 'Inventory', finance: 'Finance', supervisor: 'Farm supervisor',
} as const;

export type StaffPermission = keyof typeof staffPermissions;
type Member = {user_id: number; full_name: string; email: string; phone_number: string;
  is_active: boolean; permissions: StaffPermission[]};
type Roster = {can_create: boolean; items: Member[]};
export type StaffRequest = (path: string, body?: Record<string, unknown>, method?: string) => Promise<any>;

export function FarmStaffRoster({farmId, request}: {farmId: number; request: StaffRequest}) {
  const root = `/farms/${farmId}/staff-members`;
  const [roster, setRoster] = useState<Roster|null>(null);
  const [form, setForm] = useState<'create'|Member|null>(null);
  const [permissions, setPermissions] = useState<StaffPermission[]>([]);
  const [error, setError] = useState('');
  const [notice, setNotice] = useState('');
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    let active = true;
    void request(root).then(result => { if (active) setRoster(result); })
      .catch(problem => { if (active) setError(String(problem)); });
    return () => { active = false; };
  }, [request, root]);

  function open(member: Member|'create') {
    setError('');
    setNotice('');
    setPermissions(member === 'create' ? [] : member.permissions);
    setForm(member);
  }

  async function save(path: string, body: Record<string, unknown>, method: string, message: string) {
    setBusy(true);
    setError('');
    setNotice('');
    try {
      const member: Member = await request(path, body, method);
      setRoster(current => current && {...current, items: [...current.items.filter(row => row.user_id !== member.user_id), member]
        .sort((left, right) => left.full_name.localeCompare(right.full_name))});
      setForm(null);
      setNotice(message);
    } catch (problem) { setError(String(problem)); }
    finally { setBusy(false); }
  }

  function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!form || !permissions.length || busy) return;
    if (form === 'create') {
      const fields = new FormData(event.currentTarget);
      void save(root, {full_name: fields.get('full_name'), email: fields.get('email'),
        phone_number: fields.get('phone_number'), password: fields.get('password'), permissions}, 'POST', 'Staff account created.');
    } else {
      void save(`${root}/${form.user_id}/permissions`, {permissions}, 'PUT', 'Staff permissions updated.');
    }
  }

  return <section className="panel">
    <div className="between"><h2>Staff members</h2>
      {roster?.can_create && !form && <button type="button" disabled={busy} onClick={() => open('create')}>Add staff</button>}
    </div>
    {error && <p className="alert" role="alert">{error}</p>}
    {notice && <p className="success" role="status">{notice}</p>}
    {!roster && !error && <p role="status">Loading staff…</p>}
    {form && <form className="farmform" onSubmit={submit} key={form === 'create' ? 'create' : form.user_id}>
      <h3>{form === 'create' ? 'Add staff' : `Edit permissions for ${form.full_name}`}</h3>
      <fieldset className="staff-feeding-fields" disabled={busy}>
        {form === 'create' && <>
          <label className="field"><span>Full name</span><input required name="full_name" autoComplete="off" maxLength={120}/></label>
          <label className="field"><span>Phone number</span><input required name="phone_number" type="tel" placeholder="+233…"/></label>
          <label className="field"><span>Email</span><input required name="email" type="email" autoComplete="off" maxLength={255}/></label>
          <label className="field"><span>Initial password</span><input required type="password" name="password" autoComplete="new-password" minLength={12} maxLength={128}/></label>
        </>}
        <fieldset className="staff-feeding-fields"><legend>Permissions</legend>
          {(Object.keys(staffPermissions) as StaffPermission[]).map(permission => <label key={permission} className="consent">
            <input type="checkbox" checked={permissions.includes(permission)} onChange={event => {
              const checked = event.target.checked;
              setPermissions(current => checked
                ? permission === 'supervisor' ? ['supervisor'] : [...current.filter(value => value !== 'supervisor'), permission]
                : current.filter(value => value !== permission));
            }}/>{staffPermissions[permission]}</label>)}
          <p className="muted">Supervisors can review farm operations and activate or deactivate operational staff.</p>
          {permissions.some(permission => permission === 'processing' || permission === 'supervisor') &&
            <p className="muted">Processing is shared across the farm owner’s processing business.</p>}
        </fieldset>
        <div className="farmactions">
          <button type="submit" disabled={!permissions.length}>{busy ? 'Saving…' : form === 'create' ? 'Create staff account' : 'Save permissions'}</button>
          <button type="button" className="outline" onClick={() => setForm(null)}>Cancel</button>
        </div>
      </fieldset>
    </form>}
    {roster?.items.length === 0 && !form && <p>No staff accounts for this farm.</p>}
    {roster?.items.map(member => <div className="item" key={member.user_id}>
      <b>{member.full_name} · {member.is_active ? 'Active' : 'Inactive'}</b>
      <small>{member.email} · {member.phone_number}</small>
      <small>{member.permissions.map(permission => staffPermissions[permission]).join(', ')}</small>
      <div className="farmactions">
        {roster.can_create && <button type="button" className="outline small" disabled={busy || Boolean(form)} onClick={() => open(member)}>Edit permissions</button>}
        {(roster.can_create || !member.permissions.includes('supervisor')) && <button type="button" className="outline small"
          disabled={busy || Boolean(form)} onClick={() => {
            if (member.is_active && !window.confirm(`Deactivate ${member.full_name} and end their current sessions?`)) return;
            void save(`${root}/${member.user_id}/status`, {is_active: !member.is_active}, 'PATCH',
              member.is_active ? 'Staff account deactivated.' : 'Staff account activated.');
          }}>{member.is_active ? 'Deactivate' : 'Activate'}</button>}
      </div>
    </div>)}
  </section>;
}
