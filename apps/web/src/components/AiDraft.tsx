import { useState } from 'react';
import { AlertCircle, Check, ShieldAlert, Sparkles, X } from 'lucide-react';
import { api, ApiError, type Me, type RunDto } from '../lib/api';

const STATUS: Record<RunDto['status'], { label: string; tone: string }> = {
  RUNNING: { label: 'Running', tone: 'neutral' },
  NEEDS_REVIEW: { label: 'Draft — awaiting human review', tone: 'warn' },
  APPROVED: { label: 'Approved by reviewer', tone: 'ok' },
  REJECTED: { label: 'Rejected by reviewer', tone: 'bad' },
  FAILED: { label: 'Failed', tone: 'bad' },
  BLOCKED: { label: 'Blocked by safety checks', tone: 'bad' },
  ABSTAINED: { label: 'No analysis produced', tone: 'neutral' },
};

const FLAG_TEXT: Array<[RegExp, string]> = [
  [/^INJECTION:/, 'Source material contains text that looks like instructions to an AI. It was treated strictly as data — read the draft with extra care.'],
  [/^CONTEXT_TRUNCATED$/, 'Some material was too large to include. The draft may be incomplete.'],
  [/^CONDITIONAL_VERDICT/, 'The draft contains conditional legal wording. Confirm it describes a rule, not a finding.'],
  [/^UNSUPPORTED_HIGH_CONFIDENCE_DOWNGRADED$/, 'A confidence rating was lowered because it had no supporting reference.'],
  [/^ACTIVE_CONTENT_STRIPPED$/, 'Links or markup in the model output were removed.'],
];
const flagMessages = (flags: string[]) => [...new Set(flags.flatMap((f) => FLAG_TEXT.filter(([re]) => re.test(f)).map(([, t]) => t)))];

/** Everything here is rendered as plain React text nodes — model output is never injected as HTML. */
export default function AiDraft({ run, me, onChange, onClose }: { run: RunDto; me: Me; onChange: (r: RunDto) => void; onClose: () => void }) {
  const [note, setNote] = useState('');
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState('');
  const s = STATUS[run.status];
  const d = run.draft;
  const canReview = run.status === 'NEEDS_REVIEW' && me.user.role === 'INVESTIGATION_SUPERVISOR';
  const warnings = flagMessages(run.riskFlags);

  async function review(decision: 'APPROVED' | 'REJECTED') {
    setBusy(true); setErr('');
    try { onChange(await api.review(run.runId, decision, note.trim() || undefined)); }
    catch (e) { setErr(e instanceof ApiError ? e.message : 'Review failed.'); } finally { setBusy(false); }
  }
  const label = (ref: string) => run.refLabels[ref] ?? run.sources.find((x) => x.ref === ref)?.title ?? '';

  return (
    <div className="ai-output draft">
      <div className="ai-output-head"><b><Sparkles size={15} /> Assistant draft</b><span className={`run-status ${s.tone}`}>{s.label}</span><button aria-label="Close draft" onClick={onClose}><X size={15} /></button></div>
      <p className="draft-notice"><ShieldAlert size={13} /> {run.notice}</p>
      {warnings.map((w) => <div className="draft-warning" key={w}><AlertCircle size={14} /> {w}</div>)}
      {d && (
        <>
          <p className="draft-summary">{d.summary}</p>
          {d.items.map((it, i) => (
            <div className="draft-item" key={i}>
              <div className="draft-item-head"><b>{it.heading}</b><span className={`conf ${it.confidence}`}>{it.confidence} confidence</span></div>
              <p>{it.body}</p>
              {it.refs.length > 0 && <div className="refs">{it.refs.map((r) => <span key={r} title={label(r)}>{r}{label(r) ? ` · ${label(r)}` : ''}</span>)}</div>}
            </div>
          ))}
          {d.citations && d.citations.length > 0 && <div className="draft-block"><h4>Verbatim quotations</h4>{d.citations.map((c, i) => <blockquote key={i}><b>{c.ref}</b> “{c.quote}”</blockquote>)}</div>}
          {d.openQuestions.length > 0 && <div className="draft-block"><h4>Open questions</h4><ul>{d.openQuestions.map((q, i) => <li key={i}>{q}</li>)}</ul></div>}
          {d.limitations.length > 0 && <div className="draft-block"><h4>Limitations</h4><ul>{d.limitations.map((q, i) => <li key={i}>{q}</li>)}</ul></div>}
        </>
      )}
      {run.sources.length > 0 && (
        <div className="draft-block"><h4>Sources used</h4>
          {run.sources.map((x) => (
            <div className="source-row" key={x.ref}><b>{x.ref}</b> {x.title} — {x.locator} <small>({x.citation}, v{x.version})</small>{' '}
              {/^https:\/\//.test(x.sourceUrl) && <a href={x.sourceUrl} target="_blank" rel="noopener noreferrer">open source</a>}
            </div>
          ))}
        </div>
      )}
      {run.review && <div className="draft-block"><h4>Review</h4><p>{run.review.decision === 'APPROVED' ? 'Approved' : 'Rejected'} on {new Date(run.review.reviewedAt).toLocaleString()}{run.review.note ? ` — ${run.review.note}` : ''}</p></div>}
      {canReview && (
        <div className="review-box">
          <label>Reviewer note <small>(required to reject)</small><textarea rows={2} maxLength={1000} value={note} onChange={(e) => setNote(e.target.value)} /></label>
          {err && <div className="auth-error" role="alert">{err}</div>}
          <div className="review-actions">
            <button className="button button-primary" disabled={busy} onClick={() => review('APPROVED')}><Check size={14} /> Approve draft</button>
            <button className="button button-outline" disabled={busy} onClick={() => review('REJECTED')}>Reject</button>
          </div>
        </div>
      )}
      <small className="draft-foot">{run.agentVersion} · {run.provider} · Verify every statement against the case record before use. Run {run.runId}</small>
    </div>
  );
}
