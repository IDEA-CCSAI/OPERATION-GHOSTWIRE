import {useEffect, useId, useRef, useState, type FormEvent} from 'react';
import type {IntelligenceResult, TeamBoard, TransmissionView} from '../../shared/protocol.ts';
import {errorText, socket, unpack} from './network';

export function IntelligenceDialog({id, transmission, teams, unavailable, onClose, onResult}: {
  id: string;
  transmission?: TransmissionView;
  teams: Pick<TeamBoard, 'id' | 'name'>[];
  unavailable?: string;
  onClose: () => void;
  onResult: (result: IntelligenceResult) => void;
}) {
  const dialog = useRef<HTMLDialogElement>(null);
  const title = useId();
  const [answer, setAnswer] = useState('');
  const [suspectedTeamId, setSuspectedTeamId] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const canSubmit = !unavailable && !busy && !!suspectedTeamId && /^[A-Z]+$/.test(answer.trim());
  const visibilitySeconds = Math.ceil((transmission?.visibilityRemaining ?? 0) / 1000);
  const submissionSeconds = Math.ceil((transmission?.submissionRemaining ?? 0) / 1000);

  useEffect(() => {
    const element = dialog.current;
    element?.showModal();
    return () => element?.close();
  }, []);

  async function submit(event: FormEvent) {
    event.preventDefault();
    if (!canSubmit) return;
    setBusy(true);
    setError('');
    try {
      const result = unpack<IntelligenceResult>(await socket.timeout(3500).emitWithAck('decoder:intelligence', {
        id, answer, suspectedTeamId,
      }));
      onResult(result);
    } catch (cause) {
      setError(errorText(cause));
      setBusy(false);
    }
  }

  return <dialog ref={dialog} className="panel intel-dialog" aria-labelledby={title} onCancel={event => {
    event.preventDefault();
    if (!busy) onClose();
  }}>
    <h2 id={title}>Decode interception</h2>
    <p className="intel-intercept">
      {transmission?.ciphertext
        ? <span>Intercepted word <strong className="mono">{transmission.ciphertext}</strong></span>
        : <span>Ciphertext hidden</span>}
      {visibilitySeconds > 0 && <span>Visible for {visibilitySeconds}s</span>}
    </p>
    <p>Submit in <strong className="mono">{submissionSeconds}s</strong></p>
    <form onSubmit={submit}>
      <label>Decoded word<input autoFocus autoComplete="off" spellCheck={false} autoCapitalize="characters"
        maxLength={40} value={answer} onChange={event => setAnswer(event.target.value.toUpperCase())} disabled={busy}/></label>
      <fieldset className="intel-teams" disabled={busy}>
        <legend>Which team sent it?</legend>
        {teams.map(team => <label className="intel-team" key={team.id}>
          <input type="radio" name={title + '-team'} value={team.id} checked={suspectedTeamId === team.id}
            onChange={() => setSuspectedTeamId(team.id)}/>
          <span>{team.name}</span>
        </label>)}
      </fieldset>
      {!busy && (error || unavailable) && <p role="alert" className="error">{error || unavailable}</p>}
      <div className="row intel-actions">
        <button type="submit" className="primary" disabled={!canSubmit}>{busy ? 'Submitting…' : 'Submit to HQ'}</button>
        <button type="button" className="ghost" disabled={busy} onClick={onClose}>Cancel</button>
      </div>
    </form>
  </dialog>;
}

export function IntelligenceToast({result, onDismiss}: {result?: IntelligenceResult; onDismiss: () => void}) {
  const correct = result?.outcome === 'correct';
  const title = correct ? 'Correct team and word' : result?.outcome === 'wrong-team' ? 'Wrong team' : 'Correct team, incorrect word';
  const points = correct && result.points > 0 ? `+${result.points} points` : 'No points awarded';

  useEffect(() => {
    if (!result) return;
    const timer = window.setTimeout(onDismiss, 7000);
    return () => window.clearTimeout(timer);
  }, [result, onDismiss]);

  return <div className={result ? 'intel-toast' : 'intel-toast-quiet'} data-correct={correct}>
    <div role="status">{result && <><strong>{title}</strong><div>{points}</div></>}</div>
    {result && <button type="button" className="ghost" aria-label="Dismiss intelligence result" onClick={onDismiss}>×</button>}
  </div>;
}
