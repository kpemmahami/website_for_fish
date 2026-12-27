import {generateInstitutionTemporaryPassword} from './institutionPasswords';
import {CircleCheck, Clock, UserRoundX, Users, XCircle} from 'lucide-react';
import {DashboardAction} from './dashboardAction';
import {useEffect, useState} from 'react';

const views = {all: 'All accounts', pending: 'Pending activation', active: 'Active accounts',
  deactivated: 'Deactivated accounts', rejected: 'Rejected accounts'};
type View = keyof typeof views;
const accountActionsByStatus = {
  all: [Users, 'blue'], pending: [Clock, 'amber'], active: [CircleCheck, 'green'],
  deactivated: [UserRoundX, 'plum'], rejected: [XCircle, 'amber'],
} as const;
type Action = 'approve' | 'reject' | 'deactivate' | 'reactivate' | 'activate' | 'reset-password';
type Account = {id: number; full_name: string; email: string; account_type: string; status: View; has_verified_phone: boolean; is_suspended: boolean};
type AccountDetails = Account & {created_at: string; initial_password_required: boolean; is_institution_owner: boolean;
  last_successful_login_at?: string; activated_at?: string; password_reset_at?: string; password_changed_at?: string;
  temporary_password_expires_at?: string};
type Activity = {id: number; actor_name: string; action: string; reason?: string; created_at: string};
type Api = (path: string, body?: Record<string, unknown>) => Promise<any>;

export function AccountLifecycle({view, api}: {view: string; api: Api}) {
  const activityId = /^activity\/(\d+)$/.exec(view)?.[1];
  const detailsId = /^details\/(\d+)$/.exec(view)?.[1];
  const status = Object.hasOwn(views, view) ? view as View : null;
  const [rows, setRows] = useState<Account[]>([]);
  const [events, setEvents] = useState<Activity[]>([]);
  const [details, setDetails] = useState<AccountDetails | null>(null);
  const [offset, setOffset] = useState(0);
  const [more, setMore] = useState(false);
  const [query, setQuery] = useState('');
  const [choice, setChoice] = useState<{account: Account; action: Action} | null>(null);
  const [reason, setReason] = useState('');
  const [verified, setVerified] = useState(false);
  const [temporaryPassword, setTemporaryPassword] = useState('');
  const [revision, setRevision] = useState(0);
  const [busy, setBusy] = useState(false);
  const [notice, setNotice] = useState('');
  const [error, setError] = useState('');
  useEffect(() => {
    if (!status && !activityId && !detailsId) return;
    let current = true;
    const path = detailsId ? `/admin/accounts/${detailsId}` : activityId ? `/admin/accounts/${activityId}/activity?offset=${offset}` :
      `/admin/accounts?status=${status}&offset=${offset}&search=${encodeURIComponent(query)}`;
    api(path).then(result => {
      if (!current) return;
      if (detailsId) {setDetails(result); return;}
      if (activityId) setEvents(result.items); else setRows(result.items);
      setMore(result.has_more);
    }).catch(failure => {if (current) setError(String(failure));});
    return () => {current = false;};
  }, [activityId, api, detailsId, offset, query, revision, status]);

  if (!status && !activityId && !detailsId) return <section className="panel"><h2>User account management</h2>
    <div className="dashboard-shortcuts">{(Object.keys(views) as View[]).map(key =>
      <DashboardAction key={key} icon={accountActionsByStatus[key][0]} tone={accountActionsByStatus[key][1]}
        href={`#admin/accounts/${key}`} title={views[key]}/>)}</div></section>;

  function choose(account: Account, action: Action) {
    setChoice({account, action}); setReason(''); setVerified(false); setTemporaryPassword(''); setNotice(''); setError('');
  }
  function accountActions(account: Account) {
    return <div className="farmactions">
      {!detailsId && <a className="outline" href={`#admin/accounts/details/${account.id}`}>Account details</a>}
      <a className="outline" href={`#admin/accounts/activity/${account.id}`}>Account activity</a>
      {account.status === 'pending' && account.account_type === 'pending_farmer' && <>
        <button className="outline" onClick={() => choose(account, 'approve')}>Activate</button>
        <button className="outline" onClick={() => choose(account, 'reject')}>Reject</button>
      </>}
      {(!account.is_suspended && (account.status === 'pending' || account.status === 'active')) &&
        <button className="outline" onClick={() => choose(account, 'deactivate')}>Deactivate</button>}
      {account.status === 'deactivated' && <button className="outline" onClick={() => choose(account, 'reactivate')}>Reactivate</button>}
      {detailsId && account.status === 'pending' && account.account_type === 'institution' &&
        <button className="outline" onClick={() => choose(account, 'activate')}>Activate administrator account</button>}
      {detailsId && details?.is_institution_owner && details.account_type === 'institution' &&
        <button className="outline" onClick={() => choose(account, 'reset-password')}>Reset password</button>}
    </div>;
  }
  return <section className="panel">
    <h2>{detailsId ? 'Account details' : activityId ? 'Account activity' : views[status!]}</h2>
    {error && <p role="alert">{error}</p>}{notice && <p role="status">{notice}</p>}
    {detailsId ? details ? <>
      <b>{details.full_name}</b><p>{details.email}</p>
      <p>{details.account_type.replaceAll('_', ' ')} · {details.status}</p>
      <p>Registered {new Date(details.created_at).toLocaleDateString()}</p>
      <p>Phone {details.has_verified_phone ? 'verified' : 'unverified'}</p>
      {details.account_type === 'institution' && <dl>
        <dt>Mandatory password change</dt><dd>{details.initial_password_required ? 'Required' : 'Clear'}</dd>
        <dt>First sign-in</dt><dd>{details.last_successful_login_at ? 'Recorded' : 'No sign-in recorded'}</dd>
        {Object.entries({'Last successful sign-in': details.last_successful_login_at, 'Activated': details.activated_at,
          'Last password reset': details.password_reset_at, 'Mandatory password change completed': details.password_changed_at,
          'Temporary password expires': details.temporary_password_expires_at}).map(([label, date]) =>
          <div key={label}><dt>{label}</dt><dd>{date ? new Date(date).toLocaleString() : 'No date recorded'}</dd></div>)}
      </dl>}
      {accountActions(details)}
    </> : !error && <p role="status">Loading…</p> : activityId ? events.map(event => <div className="item" key={event.id}>
      <b>{event.action.replaceAll('_', ' ')}</b><p>{event.actor_name} · {new Date(event.created_at).toLocaleString()}</p>
      {event.reason && <p>{event.reason}</p>}
    </div>) : <>
      <label className="field">Search accounts<input type="search" value={query} maxLength={255}
        onChange={e => {setOffset(0); setQuery(e.target.value);}}/></label>
      {rows.map(account => <div className="item" key={account.id}>
        <b>{account.full_name}</b><p>{account.email} · {account.account_type.replaceAll('_', ' ')} · {account.status}</p>
        {accountActions(account)}
      </div>)}
    </>}
    {!detailsId && (!activityId ? rows.length === 0 : events.length === 0) && <p className="empty">No records found.</p>}
    {choice && <form onSubmit={async event => {
      event.preventDefault(); setBusy(true); setError('');
      try {
        const reset = choice.action === 'reset-password';
        const result = await api(`/admin/accounts/${choice.account.id}/${reset ? 'reset-institution-password' : 'access'}`,
          reset ? {reason, identity_verified: verified, temporary_password: temporaryPassword} : {reason, action: choice.action});
        setTemporaryPassword('');
        setNotice(result.message); setChoice(null); setRevision(value => value + 1);
      } catch (failure) {setError(String(failure));} finally {setBusy(false);}
    }}>
      <h3>{choice.action === 'reset-password' ? 'Reset password' : choice.action} for {choice.account.full_name}</h3>
      <label className="field">Reason<textarea required maxLength={500} value={reason} onChange={e => setReason(e.target.value)}/></label>
      {choice.action === 'reset-password' && <>
        <label><input type="checkbox" required checked={verified}
          onChange={e => setVerified(e.target.checked)}/> I verified the account holder through the approved identity procedure.</label>
        <button type="button" className="outline" onClick={() => setTemporaryPassword(generateInstitutionTemporaryPassword())}>
          Generate temporary password
        </button>
        {temporaryPassword && <label className="field">Temporary password
          <input readOnly value={temporaryPassword} autoComplete="off" onFocus={event => event.target.select()}/>
        </label>}
        <p>Save this credential in the approved secure channel before confirming the reset.</p>
      </>}
      <div className="farmactions"><button className="primary" disabled={busy || !reason.trim() ||
        (choice.action === 'reset-password' && (!verified || !temporaryPassword))}>Confirm</button>
        <button className="outline" type="button" disabled={busy} onClick={() => {setChoice(null); setTemporaryPassword('');}}>Cancel</button></div>
    </form>}
    {!detailsId && <div className="farmactions"><button className="outline" disabled={!offset} onClick={() => setOffset(offset - 50)}>Previous</button>
      <button className="outline" disabled={!more} onClick={() => setOffset(offset + 50)}>Next</button></div>}
  </section>;
}
