import {useEffect, useState, type FormEvent, type ReactNode} from 'react';
import {ClipboardCheck, Fish, Package, ShoppingBasket, Users, Wallet, Wheat} from 'lucide-react';
import {FarmStaffAccess, type AssignedUnit} from './farmStaffAccess';
import {FarmStaffRoster, staffPermissions, type StaffPermission, type StaffRequest} from './farmStaffRoster';
import {FarmExpenses} from './farmExpenses';
import {ProcessingWorkspace} from './processingWorkspace';
import type {RecordedVideo} from './staffFeedingEntry';

type Unit = {id: number; name: string; evidence_tag: string};
type Recorder = (activity: string, unit: Unit, onChange: (video: RecordedVideo|null) => void) => ReactNode;
type Upload = (activity: string, unit: Unit, video: RecordedVideo, cycle?: number) => Promise<number>;
type Context = {root: string; request: StaffRequest; units: Unit[]; readOnly: boolean; recorder: Recorder; upload: Upload};
type View = Exclude<StaffPermission, 'supervisor'>|'roster'|'review';
const workspaceIcons = {roster: Users, review: ClipboardCheck, feeding: Wheat, production: Fish,
  processing: ShoppingBasket, inventory: Package, finance: Wallet};

export function FarmStaffWork({name, permissions, request, api, download, signOut, refresh, renderFeeding, recorder, upload, chart}: {
  name: string; permissions: StaffPermission[]; request: StaffRequest;
  api: (path: string, init?: RequestInit) => Promise<Response>;
  download: (path: string, name: string) => Promise<void>; signOut: () => void; refresh: () => void;
  renderFeeding: (assignment: AssignedUnit, onSaved: () => void) => ReactNode;
  recorder: (farmId: number, ...args: Parameters<Recorder>) => ReactNode;
  upload: (farmId: number, ...args: Parameters<Upload>) => Promise<number>;
  chart: Parameters<typeof FarmExpenses>[0]['chart'];
}) {
  const supervisor = permissions.includes('supervisor');
  const tabs: View[] = supervisor ? ['roster', 'review', 'feeding', 'production', 'processing', 'inventory', 'finance']
    : permissions.filter((permission): permission is Exclude<StaffPermission, 'supervisor'> => permission !== 'supervisor');
  const [selected, setSelected] = useState<View|null>(null);
  const [farm, setFarm] = useState<{id: number; name: string}|null>(null);
  const [units, setUnits] = useState<Unit[]>([]);
  const [error, setError] = useState('');
  const loadUnits = supervisor || permissions.includes('production') || permissions.includes('inventory');
  const active = selected && tabs.includes(selected) ? selected : tabs[0];

  useEffect(() => {
    let current = true;
    void request('/farms').then(async farms => {
      if (!current) return;
      setFarm(farms[0] ?? null);
      const rows = loadUnits && farms.length ? await request(`/farms/${farms[0].id}/units`) : [];
      if (current) setUnits(rows);
    }).catch(problem => { if (current) setError(String(problem)); });
    return () => { current = false; };
  }, [request, loadUnits]);

  const context: Context|null = farm && {root: `/farms/${farm.id}`, request, units, readOnly: supervisor,
    recorder: (...args) => recorder(farm.id, ...args), upload: (...args) => upload(farm.id, ...args)};

  return <main className="main">
    <header><div><h1>{farm?.name ?? 'Farm staff workspace'}</h1><p>{name}</p></div><div className="headeractions">
      <button type="button" className="outline" onClick={refresh}>Refresh access</button>
      <button type="button" className="outline" onClick={signOut}>Sign out</button>
    </div></header>
    {error && <p role="alert" className="alert">{error}</p>}
    {farm && context && <>
      <nav className="farmactions workspace-tabs" aria-label="Staff workspace">{tabs.map(tab => {
        const Icon = workspaceIcons[tab];
        return <button key={tab} type="button" className="outline" aria-pressed={active === tab} onClick={() => setSelected(tab)}>
          <Icon size={20} aria-hidden="true"/>
          {tab === 'roster' ? 'Staff management' : tab === 'review' ? 'Review evidence' : staffPermissions[tab]}
        </button>;
      })}</nav>
      {active === 'roster' && <FarmStaffRoster farmId={farm.id} request={request}/>}
      {active === 'review' && <EvidenceReview root={context.root} request={request} download={download}/>}
      {active === 'feeding' && <FarmStaffAccess farmId={null} load={request} revoke={path => api(path, {method: 'DELETE'})} renderFeedingEntry={renderFeeding}/>}
      {active === 'production' && (supervisor ? <ProductionReview root={context.root} request={request}/> : <StaffProduction {...context}/>)}
      {active === 'inventory' && <StaffInventory {...context}/>}
      {active === 'finance' && <FarmExpenses farmId={farm.id} units={units} cycles={[]} load={request} download={download}
        onSaved={async () => {}} refreshKey={farm.id} chart={chart} canRecord={!supervisor} canApprove={false}/>}
      {active === 'processing' && <ProcessingWorkspace farmId={farm.id} api={api} load={request} download={download} onBusinessChange={refresh}/>}
    </>}
  </main>;
}

function ProductionReview({root, request}: Pick<Context, 'root'|'request'>) {
  type Summary = {cycle_id: number; unit_name: string; species: string; status: string;
    stocked_count: number; estimated_live_count: number; mortality_count: number; expected_harvest_on: string|null};
  const [cycles, setCycles] = useState<Summary[]|null>(null);
  const [error, setError] = useState('');
  useEffect(() => {
    let active = true;
    void request(`${root}/dashboard/cycles`).then(result => { if (active) setCycles(result.cycles); })
      .catch(problem => { if (active) setError(String(problem)); });
    return () => { active = false; };
  }, [root, request]);
  return <section className="panel"><h2>Production overview</h2>
    {error && <p role="alert" className="alert">{error}</p>}
    {!cycles && !error && <p role="status">Loading production cycles…</p>}
    {cycles?.length === 0 && <p>No stocking cycles.</p>}
    {cycles?.map(cycle => <div className="item" key={cycle.cycle_id}>
      <b>{cycle.unit_name} · {cycle.species} · {cycle.status}</b>
      <small>{cycle.stocked_count} stocked · {cycle.estimated_live_count} estimated live · {cycle.mortality_count} mortalities</small>
      {cycle.expected_harvest_on && <small>Expected harvest {cycle.expected_harvest_on}</small>}
    </div>)}
    <HarvestHistory root={root} request={request}/>
  </section>;
}

function EvidenceReview({root, request, download}: Pick<Context, 'root'|'request'> & {
  download: (path: string, name: string) => Promise<void>;
}) {
  const [items, setItems] = useState<{id: number; record_type: string; verification_status: string; captured_at: string}[]>([]);
  const [error, setError] = useState('');
  const [pending, setPending] = useState<number|null>(null);
  useEffect(() => {
    let active = true;
    void request(`${root}/evidence-review`).then(rows => { if (active) setItems(rows); })
      .catch(problem => { if (active) setError(String(problem)); });
    return () => { active = false; };
  }, [request, root]);
  async function verify(id: number) {
    const notes = window.prompt('Enter verification notes (at least 5 characters)')?.trim();
    if (!notes || notes.length < 5) return;
    setPending(id);
    setError('');
    try {
      const item = await request(`${root}/evidence/${id}/verification`, {verification_status: 'verified', notes});
      setItems(current => current.map(row => row.id === id ? item : row));
    } catch (problem) { setError(String(problem)); }
    finally { setPending(null); }
  }
  return <section className="panel"><h2>Evidence review</h2>
    {error && <p role="alert" className="alert">{error}</p>}
    {!items.length && !error && <p>No evidence to review.</p>}
    {items.map(item => <div className="item" key={item.id}>
      <b>{item.record_type.replaceAll('_', ' ')} · {item.verification_status}</b>
      <small>{new Date(item.captured_at).toLocaleString()}</small>
      <button type="button" className="outline" onClick={() => void download(`${root}/evidence/${item.id}/video`, `evidence-${item.id}`)}>Download video</button>
      {item.verification_status !== 'verified' && <button type="button" className="outline" disabled={pending !== null} onClick={() => void verify(item.id)}>Mark verified</button>}
    </div>)}
  </section>;
}

type Cycle = {id: number; species: string; stocked_on: string; closed_at?: string};
const activities = {stocking: 'Stocking', mortality: 'Mortality', growth: 'Growth sample', water_quality: 'Water quality', harvest: 'Harvest'} as const;
type Activity = keyof typeof activities;

function StaffProduction({root, units, request, recorder, upload}: Context) {
  const [unitId, setUnitId] = useState('');
  const [cycleId, setCycleId] = useState('');
  const [cycles, setCycles] = useState<Cycle[]>([]);
  const [activity, setActivity] = useState<Activity>('mortality');
  const [recording, setRecording] = useState<{key: string; video: RecordedVideo}|null>(null);
  const [evidence, setEvidence] = useState<number|null>(null);
  const [recorderRevision, setRecorderRevision] = useState(0);
  const [busy, setBusy] = useState(false);
  const [status, setStatus] = useState('');
  const [error, setError] = useState('');
  const unit = units.find(row => row.id === Number(unitId));
  const path = `${root}/units/${unitId}`;
  const stocking = activity === 'stocking';
  const recordingKey = `${unitId}:${stocking ? '' : cycleId}:${activity}`;
  const video = recording?.key === recordingKey ? recording.video : null;
  useEffect(() => {
    if (!unitId) return;
    let active = true;
    void request(`${path}/cycles`).then(rows => { if (active) setCycles(rows); })
      .catch(problem => { if (active) setError(String(problem)); });
    return () => { active = false; };
  }, [path, request, unitId]);
  async function save(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!unit || (!stocking && !cycleId) || !video || busy) return;
    const form = event.currentTarget;
    const fields = new FormData(form);
    const date = video.capturedAt.slice(0,10);
    const notes = fields.get('notes');
    const harvestWeight = Number(fields.get('harvest_weight'));
    const loss = Number(fields.get('loss'));
    if (activity === 'harvest' && (!Number.isFinite(harvestWeight) || harvestWeight <= 0 || loss >= harvestWeight)) {
      setError('Enter a positive harvest weight and a loss below that weight.');
      return;
    }
    const data = stocking ? {species: fields.get('species'), stocked_count: Number(fields.get('count')),
      initial_average_weight_g: Number(fields.get('weight')), stocked_on: date, notes}
      : activity === 'harvest' ? {cycle_id: Number(cycleId), harvested_on: date, quantity_kg: harvestWeight,
        fish_count: Number(fields.get('count')), loss_kg: loss, grade: fields.get('grade'), notes}
      : activity === 'mortality' ? {dead_count: Number(fields.get('count')), observed_on: date, notes}
      : activity === 'growth' ? {weights_g: String(fields.get('weights')).split(',').map(Number), sampled_on: date, notes}
      : {observed_at: video.capturedAt, ...Object.fromEntries(['temperature_c','dissolved_oxygen_mg_l','ph','ammonia_mg_l','nitrite_mg_l']
        .filter(key => String(fields.get(key)).trim()).map(key => [key, Number(fields.get(key))])), notes};
    setBusy(true); setError(''); setStatus('');
    try {
      const attached = evidence ?? await upload(activity, unit, video, stocking ? undefined : Number(cycleId));
      setEvidence(attached);
      const operation = stocking ? `${path}/cycles?evidence_id=${attached}`
        : activity === 'harvest' ? `${root}/sales/harvests?evidence_id=${attached}`
        : activity === 'water_quality' ? `${path}/water-quality?cycle_id=${cycleId}&evidence_id=${attached}`
        : `${path}/cycles/${cycleId}/${activity === 'growth' ? 'samples' : 'mortality'}?evidence_id=${attached}`;
      await request(operation, data);
      form.reset(); setRecording(null); setEvidence(null); setCycleId(''); setRecorderRevision(current => current + 1);
      setStatus(activity === 'harvest' ? 'Harvest recorded and added to harvest stock.' : 'Production record saved.');
      if (stocking) setCycles(await request(`${path}/cycles`));
    } catch (problem) { setError(String(problem)); }
    finally { setBusy(false); }
  }
  return <section className="panel"><h2>Production</h2>
    {error && <p role="alert" className="alert">{error}</p>}{status && <p role="status" className="success">{status}</p>}
    <label className="field"><span>Production unit</span><select value={unitId} disabled={busy || !!video} onChange={event => {
      setUnitId(event.target.value); setCycleId(''); setCycles([]); setError('');
    }}><option value="">Choose a unit</option>{units.map(row => <option key={row.id} value={row.id}>{row.name}</option>)}</select></label>
    {unit &&
      <form className="farmform" onSubmit={event => void save(event)}><fieldset className="staff-feeding-fields" disabled={busy}>
        <label className="field"><span>Record type</span><select value={activity} disabled={!!video} onChange={event => setActivity(event.target.value as Activity)}>
          {Object.entries(activities).map(([key,label]) => <option key={key} value={key}>{label}</option>)}
        </select></label>
        {!stocking && <label className="field"><span>Active stocking cycle</span><select required value={cycleId} disabled={!!video} onChange={event => setCycleId(event.target.value)}>
          <option value="">Choose a cycle</option>{cycles.filter(row => !row.closed_at).map(row => <option key={row.id} value={row.id}>{row.species} · {row.stocked_on}</option>)}
        </select></label>}
        {stocking && <>
          <label className="field"><span>Species</span><input name="species" required minLength={2} maxLength={100}/></label>
          <label className="field"><span>Fish stocked</span><input name="count" type="number" required min="1" step="1"/></label>
          <label className="field"><span>Average weight per fish (g)</span><input name="weight" type="number" required min="0.01" step="any"/></label>
        </>}
        {activity === 'mortality' && <label className="field"><span>Fish found dead</span><input name="count" type="number" required min="0" step="1"/></label>}
        {activity === 'harvest' && <>
          <label className="field"><span>Fish harvested</span><input name="count" type="number" required min="1" step="1"/></label>
          <label className="field"><span>Harvest weight (kg)</span><input name="harvest_weight" type="number" required min="0.01" step="any"/></label>
          <label className="field"><span>Loss (kg)</span><input name="loss" type="number" min="0" step="any"/></label>
          <label className="field"><span>Grade</span><input name="grade" maxLength={80}/></label>
        </>}
        {activity === 'growth' && <label className="field"><span>Fish weights in grams, separated by commas</span><input required name="weights"/></label>}
        {activity === 'water_quality' && [['temperature_c','Temperature (°C)'],['dissolved_oxygen_mg_l','Dissolved oxygen (mg/L)'],
          ['ph','pH'],['ammonia_mg_l','Ammonia (mg/L)'],['nitrite_mg_l','Nitrite (mg/L)']].map(([key,label]) =>
          <label key={key} className="field"><span>{label}</span><input type="number" step="any" name={key}/></label>)}
        <label className="field"><span>Notes</span><textarea name="notes" maxLength={activity === 'harvest' ? 1000 : 2000}/></label>
        {(stocking || cycleId) && <div key={`${recordingKey}:${recorderRevision}`}>{recorder(activity, unit, value => {
          setRecording(value ? {key: recordingKey, video: value} : null); setEvidence(null);
        })}</div>}
        <button type="submit" disabled={!video}>{busy ? 'Saving…' : 'Save production record'}</button>
      </fieldset></form>}
    <HarvestHistory key={recorderRevision} root={root} request={request}/>
  </section>;
}

function HarvestHistory({root, request}: Pick<Context, 'root'|'request'>) {
  type Harvest = {id: number; cycle_id: number; harvested_on: string; quantity_kg: number; available_kg: number; fish_count: number};
  const [items, setItems] = useState<Harvest[]|null>(null);
  const [error, setError] = useState('');
  useEffect(() => {
    let current = true;
    void request(`${root}/sales/harvests`).then(rows => { if (current) setItems(rows); })
      .catch(problem => { if (current) setError(String(problem)); });
    return () => { current = false; };
  }, [root, request]);
  return <section>
    <h3>Harvest history</h3>
    {error && <p role="alert" className="alert">{error}</p>}
    {!items && !error && <p role="status">Loading harvests…</p>}
    {items?.length === 0 && <p>No harvests recorded.</p>}
    {items?.slice().reverse().map(item => <div className="item" key={item.id}>
      <b>{item.harvested_on} · Cycle #{item.cycle_id}</b>
      <small>{item.fish_count} fish · {item.quantity_kg} kg harvested · {item.available_kg} kg available</small>
    </div>)}
  </section>;
}

function StaffInventory(context: Context) {
  const {root, request, readOnly} = context;
  const [products, setProducts] = useState<{id: number; name: string; stock_kg: number}[]>([]);
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  useEffect(() => {
    let active = true;
    void request(`${root}/feeds`).then(rows => { if (active) setProducts(rows); })
      .catch(problem => { if (active) setError(String(problem)); });
    return () => { active = false; };
  }, [request, root]);
  async function save(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const form = event.currentTarget;
    const fields = new FormData(form);
    setBusy(true); setError('');
    try {
      const feed = await request(`${root}/feeds`, {name: fields.get('name'), supplier: fields.get('supplier') || null});
      setProducts(current => [...current, {...feed, stock_kg: 0}]);
      form.reset();
    } catch (problem) { setError(String(problem)); }
    finally { setBusy(false); }
  }
  return <section className="panel"><h2>Feed inventory</h2>
    {error && <p role="alert" className="alert">{error}</p>}
    {products.map(product => <p className="item" key={product.id}><b>{product.name}</b> · {product.stock_kg} kg</p>)}
    {!readOnly && <form className="farmform" onSubmit={event => void save(event)}>
      <label className="field"><span>Feed product name</span><input name="name" required minLength={2} maxLength={120}/></label>
      <label className="field"><span>Supplier</span><input name="supplier" maxLength={120}/></label>
      <button type="submit" disabled={busy}>Add feed product</button>
    </form>}
    {!readOnly && products.length > 0 && context.units.length > 0 && <FeedReceipt {...context} products={products}
      onSaved={async () => setProducts(await request(`${root}/feeds`))}/>}
  </section>;
}

function FeedReceipt({root, request, units, products, recorder, upload, onSaved}: Context & {
  products: {id: number; name: string}[]; onSaved: () => Promise<void>;
}) {
  const [unitId, setUnitId] = useState('');
  const [recording, setRecording] = useState<{unitId: string; video: RecordedVideo}|null>(null);
  const [evidence, setEvidence] = useState<number|null>(null);
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState('');
  const [error, setError] = useState('');
  const unit = units.find(row => row.id === Number(unitId));
  const video = recording?.unitId === unitId ? recording.video : null;
  async function save(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!unit || !video || busy) return;
    const form = event.currentTarget;
    const fields = new FormData(form);
    setBusy(true); setError(''); setMessage('');
    try {
      const attached = evidence ?? await upload('feed_delivery', unit, video);
      setEvidence(attached);
      await request(`${root}/feeds/${fields.get('feed_id')}/receipts?unit_id=${unit.id}&evidence_id=${attached}`, {
        quantity_kg: Number(fields.get('quantity')), total_cost_ghs: Number(fields.get('cost')),
        occurred_on: video.capturedAt.slice(0, 10), notes: fields.get('notes'),
      });
      form.reset(); setUnitId(''); setRecording(null); setEvidence(null); setMessage('Feed receipt recorded.');
      await onSaved();
    } catch (problem) { setError(String(problem)); }
    finally { setBusy(false); }
  }
  return <form className="farmform" onSubmit={event => void save(event)}><h3>Receive feed stock</h3>
    {message && <p role="status" className="success">{message}</p>}{error && <p role="alert" className="alert">{error}</p>}
    <fieldset className="staff-feeding-fields" disabled={busy}>
      <label className="field"><span>Feed product</span><select name="feed_id" required><option value="">Choose feed</option>
        {products.map(row => <option key={row.id} value={row.id}>{row.name}</option>)}</select></label>
      <label className="field"><span>Receiving unit</span><select required disabled={!!video} value={unitId} onChange={event => setUnitId(event.target.value)}>
        <option value="">Choose a unit</option>{units.map(row => <option key={row.id} value={row.id}>{row.name}</option>)}</select></label>
      <label className="field"><span>Quantity received (kg)</span><input type="number" name="quantity" required min="0.01" step="any"/></label>
      <label className="field"><span>Total cost (GHS)</span><input type="number" name="cost" required min="0" step="0.01"/></label>
      <label className="field"><span>Notes</span><textarea name="notes" maxLength={1000}/></label>
      {unit && <div key={unitId}>{recorder('feed_delivery', unit, value => {
        setRecording(value ? {unitId, video: value} : null); setEvidence(null);
      })}</div>}
      <button type="submit" disabled={!video}>{busy ? 'Saving…' : 'Record feed receipt'}</button>
    </fieldset>
  </form>;
}
