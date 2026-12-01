import {useEffect, useState} from 'react';

interface CollectionRow {
  id?: number;
  loan_id: number;
  account_number: string;
  customer_name: string;
  farm_name?: string;
  amount_ghs?: number;
  reference?: string;
  deposited_ghs?: number;
  evidence_id?: number | null;
  evidence_media_type?: string | null;
}
interface CollectionPage {
  day?: string;
  items: CollectionRow[];
  has_more: boolean;
  total_ghs?: number;
  count?: number;
  deposited_ghs?: number;
  standalone_items?: DepositRow[];
  can_sign_off_deposits?: boolean;
  deposit_signoff?: DepositSignoff | null;
}
interface DepositSignoff {
  statement_reference: string;
  recorded_ghs: number;
  signed_at: string;
}
interface DepositRow {
  id: number;
  customer_name: string;
  reference: string;
  deposited_ghs: number;
  evidence_id: number;
  evidence_media_type?: string | null;
}
const currency = new Intl.NumberFormat('en-GH', {style: 'currency', currency: 'GHS'});

export function depositStatementDifference(statement: string, recorded: number): number | null {
  if (!/^\d{1,12}(?:\.\d{1,2})?$/.test(statement)) return null;
  return Math.round(Number(statement) * 100) - Math.round(recorded * 100);
}

function DepositReconciliation({recorded, signoff, save}: {
  recorded: number;
  signoff?: DepositSignoff | null;
  save?: (statement: string, reference: string) => Promise<DepositSignoff>;
}) {
  const [statement, setStatement] = useState('');
  const [reference, setReference] = useState('');
  const [saved, setSaved] = useState<DepositSignoff | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const latest = saved ?? signoff;
  const difference = depositStatementDifference(statement, recorded);
  return <section>
    <h3>Daily deposit reconciliation</h3>
    <p>Recorded deposits in your collection scope: {currency.format(recorded)}</p>
    <label className="field"><span>Statement deposit total (GHS)</span>
      <input type="text" inputMode="decimal" maxLength={15} value={statement}
        onChange={event => setStatement(event.target.value)}
        aria-invalid={statement !== '' && difference === null} aria-describedby="deposit-comparison"/>
    </label>
    <p id="deposit-comparison" role="status">{difference === null
      ? 'Enter the deposit total from an independent statement for the same date and scope.'
      : difference === 0 ? 'Statement matches recorded deposits.'
        : `Statement is ${currency.format(Math.abs(difference) / 100)} ${difference > 0 ? 'above' : 'below'} recorded deposits.`}</p>
    {latest && <p role="status">Sign-off saved for {latest.statement_reference} · {currency.format(latest.recorded_ghs)}
      {' · '}{new Date(latest.signed_at).toLocaleString('en-GH', {timeZone: 'Africa/Accra'})}.
      {Math.round(latest.recorded_ghs * 100) !== Math.round(recorded * 100) && ' Recorded deposits have changed since sign-off.'}</p>}
    {save && <>
      <label className="field"><span>Statement reference</span>
        <input value={reference} maxLength={120} onChange={event => setReference(event.target.value)}/>
      </label>
      <button type="button" className="outline" disabled={busy || difference !== 0 || !reference.trim()}
        onClick={async () => {
          setBusy(true);
          setError('');
          try { setSaved(await save(statement, reference.trim())); }
          catch (failure) { setError(String(failure)); }
          finally { setBusy(false); }
        }}>Save deposit sign-off</button>
      {error && <p role="alert">{error}</p>}
    </>}
  </section>;
}

export function LoanCollections({institutionId, load, collect, video, refresh, saveDepositSignoff}: {
  institutionId: number;
  load: (path: string) => Promise<CollectionPage>;
  collect: (loanId: number) => void;
  video: (id: number, mediaType?: string | null) => void;
  refresh: unknown;
  saveDepositSignoff: (path: string, body: {day: string; statement_ghs: string; statement_reference: string}) => Promise<DepositSignoff>;
}) {
  const [view, setView] = useState<'daily' | 'customers'>('daily');
  const [search, setSearch] = useState('');
  const [query, setQuery] = useState('');
  const [day, setDay] = useState(() => new Date().toISOString().slice(0, 10));
  const [offset, setOffset] = useState(0);
  const [result, setResult] = useState<CollectionPage | null>(null);
  const [error, setError] = useState('');
  useEffect(() => {
    let current = true;
    setResult(null);
    setError('');
    const params = new URLSearchParams({offset: String(offset)});
    params.set(view === 'daily' ? 'day' : 'search', view === 'daily' ? day : query);
    const resource = view === 'daily' ? 'collections' : 'collection-customers';
    load('/finance/institutions/'+institutionId+'/'+resource+'?'+params).then(
      data => {if (current) setResult(data)},
      failure => {if (current) setError(String(failure))},
    );
    return () => {current = false};
  }, [day, institutionId, load, offset, query, refresh, view]);

  return <section className="panel">
    <div className="farmactions">
      <button type="button" className="outline" aria-pressed={view === 'daily'} onClick={() => {setOffset(0);setView('daily')}}>Daily collections</button>
      <button type="button" className="outline" aria-pressed={view === 'customers'} onClick={() => {setOffset(0);setView('customers')}}>Find a customer</button>
    </div>
    <h2>{view === 'daily' ? 'Daily collections' : 'Find a customer'}</h2>
    {view === 'daily' ? <label className="field"><span>Collection date</span>
      <input type="date" required value={day} onChange={e => {if (e.target.value) {setDay(e.target.value);setOffset(0)}}}/>
    </label> : <form onSubmit={e => {e.preventDefault();setOffset(0);setQuery(search)}}>
      <label className="field"><span>Customer name or loan account number</span>
        <input type="search" value={search} maxLength={120} onChange={e => setSearch(e.target.value)}/>
      </label>
      <button className="primary">Search</button>
    </form>}
    {error && <p role="alert">{error}</p>}
    {!result && !error && <p role="status">Loading…</p>}
    {result && view === 'daily' && <p>{result.count} posted repayments · {currency.format(result.total_ghs ?? 0)}</p>}
    {view === 'daily' && <div hidden={result?.day !== day || result.deposited_ghs == null}>
      <DepositReconciliation key={`${institutionId}-${day}`} recorded={result?.deposited_ghs ?? 0}
        signoff={result?.deposit_signoff} save={result?.can_sign_off_deposits ? (statement, reference) =>
          saveDepositSignoff(`/finance/institutions/${institutionId}/collections/deposit-signoff`,
            {day, statement_ghs: statement, statement_reference: reference}) : undefined}/>
    </div>}
    {result?.items.map(row => <div className="item" key={row.id ?? row.loan_id}>
      <b>{row.customer_name}</b>
      <p>{row.account_number}{row.farm_name && ' · '+row.farm_name}</p>
      {view === 'customers' ?
        <button type="button" className="outline" onClick={() => collect(row.loan_id)}>Collect loan repayment</button> :
        <><p>{currency.format(row.amount_ghs ?? 0)} applied to loan</p>
        {!!row.deposited_ghs && <p>{currency.format(row.deposited_ghs)} excess deposit · {row.reference}</p>}
        {row.evidence_id != null && <button type="button" className="outline" onClick={() => video(row.evidence_id!, row.evidence_media_type)}>Review video</button>}</>}
    </div>)}
    {view === 'daily' && result?.standalone_items?.map(row => <div className="item" key={`deposit-${row.id}`}>
      <b>{row.customer_name}</b>
      <p>{currency.format(row.deposited_ghs)} standalone deposit · {row.reference}</p>
      <button type="button" className="outline" onClick={() => video(row.evidence_id, row.evidence_media_type)}>Review deposit video</button>
    </div>)}
    {result?.items.length === 0 && <p className="empty">{view === 'daily' ? 'No repayments posted for this date.' : 'No active loan accounts match this search.'}</p>}
    <div className="farmactions">
      <button type="button" className="outline" disabled={!offset} onClick={() => setOffset(offset - 25)}>Previous</button>
      <button type="button" className="outline" disabled={!result?.has_more} onClick={() => setOffset(offset + 25)}>Next</button>
    </div>
  </section>;
}
