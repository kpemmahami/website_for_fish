import {Fragment, useEffect, useState, type FormEvent, type ReactNode} from 'react';
import type {AssignedUnit} from './farmStaffAccess';

export type RecordedVideo = {
  blob: Blob;
  capturedAt: string;
  deviceRecordedAt: string;
  latitude?: number;
  longitude?: number;
  gpsAccuracy?: number;
  challengeId?: number;
  challengeCode?: string;
};

type FeedingOptions = {
  location_configured: boolean;
  cycles: {
    id: number;
    species: string;
    stocked_on: string;
    feeding_date: string;
    schedule_id: number|null;
    recommendation_id: number|null;
    sessions: {
      number: number;
      name: string|null;
      scheduled_time: string|null;
      deadline: string;
      status: string;
    }[];
  }[];
  feeds: {id: number; name: string}[];
};

export function StaffFeedingEntry({unit, load, post, upload, recorder, onSaved}: {
  unit: AssignedUnit;
  load: (path: string) => Promise<FeedingOptions>;
  post: (path: string, body: Record<string, unknown>) => Promise<unknown>;
  upload: (cycleId: number, tag: string, video: RecordedVideo) => Promise<number>;
  recorder: (onChange: (video: RecordedVideo|null) => void) => ReactNode;
  onSaved: () => void;
}) {
  const root = `/farms/${unit.farm_id}/units/${unit.unit_id}`;
  const [options, setOptions] = useState<FeedingOptions|null>(null);
  const [cycleId, setCycleId] = useState('');
  const [feedId, setFeedId] = useState('');
  const [sessionNumber, setSessionNumber] = useState('');
  const [quantity, setQuantity] = useState('');
  const [tag, setTag] = useState('');
  const [notes, setNotes] = useState('');
  const [recording, setRecording] = useState<{video: RecordedVideo; cycleId: string; tag: string}|null>(null);
  const [evidenceId, setEvidenceId] = useState<number|null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');

  useEffect(() => {
    let active = true;
    void load(`${root}/staff-feeding-options`).then(result => {
      if (active) setOptions(result);
    }).catch(problem => {
      if (active) setError(String(problem));
    });
    return () => { active = false; };
  }, [load, root]);

  const cycle = options?.cycles.find(row => row.id === Number(cycleId));
  const video = recording?.cycleId === cycleId && recording.tag === tag.trim() ? recording.video : null;
  const sessions = cycle?.sessions ?? [];
  const availableSessions = sessions.filter(row => row.status === 'due' ||
    (row.status === 'upcoming' && !row.scheduled_time));
  const session = availableSessions.find(row => row.number === Number(sessionNumber));

  async function save(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (busy || !cycle || !video) return;
    const fedOn = video.capturedAt.slice(0, 10);
    if (session && (fedOn !== cycle.feeding_date || (cycle.schedule_id && (
      !session.scheduled_time || Date.parse(video.capturedAt) < Date.parse(`${fedOn}T${session.scheduled_time}Z`) ||
      Date.parse(video.capturedAt) >= Date.parse(session.deadline)
    )))) {
      setError('The video was recorded outside this session. Select Unscheduled or record again.');
      return;
    }
    setBusy(true);
    setError('');
    try {
      const attached = evidenceId ?? await upload(cycle.id, tag.trim(), video);
      setEvidenceId(attached);
      await post(`${root}/cycles/${cycle.id}/feeding?evidence_id=${attached}`, {
        feed_id: Number(feedId), quantity_kg: Number(quantity), notes: notes.trim(),
        fed_on: fedOn, actual_fed_at: video.capturedAt,
        ...(session && {
          session_number: session.number, schedule_id: cycle.schedule_id,
          recommendation_id: cycle.recommendation_id,
        }),
      });
      onSaved();
    } catch (problem) {
      setError(String(problem));
    } finally {
      setBusy(false);
    }
  }

  if (!options) return error ? <p role="alert">{error}</p> : <p role="status">Loading feeding options…</p>;
  if (!options.location_configured || !options.cycles.length || !options.feeds.length) {
    return <p>Ask the farm owner to check the unit’s GPS location, active cycle, and feed products.</p>;
  }
  return <form className="farmform" onSubmit={event => void save(event)}>
    <fieldset className="staff-feeding-fields" disabled={busy}>
      <label className="field"><span>Active stocking cycle</span>
        <select required value={cycleId} disabled={Boolean(video)} onChange={event => {
          setCycleId(event.target.value);
          setSessionNumber('');
        }}>
          <option value="">Select cycle</option>
          {options.cycles.map(row => <option key={row.id} value={row.id}>{row.species} · {row.stocked_on}</option>)}
        </select>
      </label>
      {sessions.length > 0 && <label className="field"><span>Feeding session</span>
        <select value={sessionNumber} onChange={event => setSessionNumber(event.target.value)}>
          <option value="">Unscheduled</option>
          {availableSessions.map(row => <option key={row.number} value={row.number}>
            {row.name || `Session ${row.number}`}{row.scheduled_time ? ` · ${row.scheduled_time}` : ''}
          </option>)}
        </select>
      </label>}
      <label className="field"><span>Feed product</span>
        <select required value={feedId} onChange={event => setFeedId(event.target.value)}>
          <option value="">Select feed</option>
          {options.feeds.map(row => <option key={row.id} value={row.id}>{row.name}</option>)}
        </select>
      </label>
      <label className="field"><span>Feed quantity (kg)</span><input required type="number" min="0" step="any" value={quantity}
        onChange={event => setQuantity(event.target.value)}/></label>
      <label className="field"><span>Physical unit tag</span><input required maxLength={32} value={tag} disabled={Boolean(video)}
        onChange={event => setTag(event.target.value)}/></label>
      <label className="field"><span>{sessions.length > 0 && !session ? 'Reason for unscheduled feeding' : 'Feeding notes'}</span>
        <textarea required={sessions.length > 0 && !session} maxLength={1000} value={notes}
          onChange={event => setNotes(event.target.value)}/>
      </label>
      {cycle && tag.trim() && <Fragment key={`${cycleId}:${tag.trim()}`}>
        {recorder(recorded => {
          setRecording(recorded ? {video: recorded, cycleId, tag: tag.trim()} : null);
          setEvidenceId(null);
        })}
      </Fragment>}
      {error && <p role="alert" className="alert">{error}</p>}
      <button type="submit" disabled={!video || !(Number(quantity) > 0) || (sessions.length > 0 && !session && !notes.trim())}>
        {busy ? 'Saving…' : 'Save feeding'}
      </button>
    </fieldset>
  </form>;
}
