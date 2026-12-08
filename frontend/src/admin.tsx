import {useState, type FormEvent} from 'react';
import {Link, Navigate, useLocation} from 'react-router-dom';
import {callSigns, defaultConfig, scoringLabels, type AdminTeam, type Config, type Snapshot} from '../../shared/protocol.ts';
import {Scoreboard, Timer, teamStatus} from './layout';
import {Results, ScoreBreakdown} from './mission';
import {errorText, post, refreshSession, useLive} from './network';

export function Admin() {
  const {snapshot, connected} = useLive();
  const {pathname} = useLocation();
  if (!snapshot) return <div className="page-title"><h1>Game master</h1><p>Connecting to headquarters…</p></div>;
  if (!snapshot.admin) {
    if (pathname !== '/admin') return <Navigate to="/admin" replace/>;
    return <><Link className="button ghost" to="/">Back to home</Link><Login connected={connected}/></>;
  }
  const route = {CONFIGURING: 'setup', LOBBY: 'lobby', ACTIVE: 'live', PAUSED: 'live', FINISHED: 'results'}[snapshot.state];
  if (pathname !== '/admin/' + route) return <Navigate to={'/admin/' + route} replace/>;
  return <>
    <div className="admin-bar"><div className="row"><Link className="button ghost" to="/">Back to home</Link>
      <span className="eyebrow">Headquarters / {snapshot.state}</span></div>
      <AdminAction path="admin/logout" after={refreshSession}>Sign out</AdminAction></div>
    {!connected && <p role="status" className="notice">Connection lost. Reconnecting to headquarters…</p>}
    {snapshot.state === 'CONFIGURING' ? <Setup key={snapshot.gameId} initial={snapshot.admin.config}/>
      : snapshot.state === 'FINISHED' ? <>
        <Results snapshot={snapshot} />
        <AdminAction path="admin/control" value="reset" confirm="Clear these results and revoke all team codes?">Reset operation</AdminAction>
      </> : <Dashboard snapshot={snapshot}/>}
  </>;
}

function Login({connected}: {connected: boolean}) {
  const [password, setPassword] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  async function login(event: FormEvent) {
    event.preventDefault(); setBusy(true); setError('');
    try { await post('admin/login', password); refreshSession(); }
    catch (error) {setError(errorText(error)); setBusy(false);}
  }
  return <section className="panel form-card"><p className="eyebrow">Headquarters</p><h1>Game master</h1>
    <form onSubmit={login}><label>Password<input type="password" autoComplete="current-password" required value={password}
      onChange={event => setPassword(event.target.value)}/></label>
      {error && <p role="alert" className="error">{error}</p>}
      <button className="primary" disabled={!connected || busy}>Sign in</button>
    </form>
  </section>;
}

const fields = [
  ['minChannel', 'First channel', 1, 999], ['maxChannel', 'Last channel', 1, 999],
  ['words', 'Words per mission', 2, 30], ['minutes', 'Duration in minutes', 1, 180],
  ['threshold', 'Compromise threshold', 1, 29], ['visibility', 'Ciphertext visibility (seconds)', 3, 120],
  ['submissionWindow', 'Intelligence submission window (seconds)', 3, 300],
] as const;
function Setup({initial}: {initial: Config}) {
  const {connected} = useLive();
  const [config, setConfig] = useState<Config>(() => structuredClone(initial));
  const [feedback, setFeedback] = useState<{text: string; error: boolean}>();
  const [busy, setBusy] = useState(false);
  function change<Key extends keyof Config>(key: Key, value: Config[Key]) {
    setConfig(current => ({...current, [key]: value}));
    setFeedback(undefined);
  }
  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const action = (event.nativeEvent as SubmitEvent).submitter?.getAttribute('value') ?? 'validate';
    setBusy(true); setFeedback(undefined);
    try {
      await post('admin/' + action, config);
      if (action === 'validate') setFeedback({text: 'Configuration is valid.', error: false});
    } catch (error) {setFeedback({text: errorText(error), error: true});}
    finally {setBusy(false);}
  }
  return <>
    <div className="page-title"><h1>Set up the operation</h1><p>Opening the lobby locks these settings and generates the team codes and assignments.</p></div>
    <form className="setup-form" onSubmit={submit}>
      <div className="two-col">
        <section className="panel"><h2>Teams and channels</h2>
          <label>Number of teams<select value={config.teamCount} onChange={event => change('teamCount', Number(event.target.value))}>
            {[2, 3, 4, 5, 6].map(value => <option key={value}>{value}</option>)}
          </select></label>
          <div className="form-grid">{callSigns.slice(0, config.teamCount).map((name, index) => <label key={name}>Team {index + 1} name
            <input value={config.teamNames[index] ?? ''} maxLength={24} placeholder={name} onChange={event => {
              const names = Array.from({length: config.teamCount}, (_, i) => config.teamNames[i] ?? '');
              names[index] = event.target.value; change('teamNames', names);
            }}/></label>)}</div>
          <div className="form-grid">{fields.slice(0,2).map(([key, label, min, max]) =>
            <label key={key}>{label}<input type="number" required min={min} max={max} value={Number.isNaN(config[key]) ? '' : config[key]}
              onChange={event => change(key, event.target.valueAsNumber)}/></label>)}</div>
        </section>
        <section className="panel"><h2>Mission settings</h2>
          <div className="form-grid">{fields.slice(2).map(([key, label, min, max]) =>
            <label key={key}>{label}<input type="number" required min={min} max={max} value={Number.isNaN(config[key]) ? '' : config[key]}
              onChange={event => change(key, event.target.valueAsNumber)}/></label>)}</div>
          <p className="hint">Both intelligence timers start when a word is transmitted.</p>
          <label>Team cipher<select value={config.cipher} onChange={event => change('cipher', event.target.value as Config['cipher'])}>
            <option value="Random">Random assignment</option><option>Atbash</option><option>Reverse Word</option>
          </select></label>
          <label className="check"><input type="checkbox" checked={config.lateJoin} onChange={event => change('lateJoin', event.target.checked)}/>Allow late joining</label>
          <label className="check"><input type="checkbox" checked={config.audio} onChange={event => change('audio', event.target.checked)}/>Enable live radio audio</label>
        </section>
        <section className="panel"><h2>Scoring</h2><div className="form-grid">
          {Object.entries(scoringLabels).map(([id, label]) => {
            const key = id as keyof Config['scoring'];
            return <label key={id}>{label}<input type="number" required min={id === 'penalty' ? -10000 : 0} max={id === 'penalty' ? 0 : 10000}
              value={Number.isNaN(config.scoring[key]) ? '' : config.scoring[key]}
              onChange={event => change('scoring', {...config.scoring, [key]: event.target.valueAsNumber})}/></label>;
          })}
        </div></section>
      </div>
      <div className="row sticky-actions">
        <button type="submit" value="open" className="primary" disabled={!connected || busy}>Open lobby</button>
        <button type="submit" value="validate" className="ghost" disabled={!connected || busy}>Validate configuration</button>
        <button type="button" className="ghost" onClick={() => {setConfig(structuredClone(defaultConfig)); setFeedback(undefined);}}>Restore defaults</button>
      </div>
      {feedback && <p role={feedback.error ? 'alert' : 'status'} className={feedback.error ? 'error' : 'success'}>{feedback.text}</p>}
    </form>
  </>;
}

function AdminAction({path, value, children, confirm, after, primary}: {
  path: string; value?: unknown; children: string; confirm?: string; after?: () => void; primary?: boolean;
}) {
  const {connected} = useLive();
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  async function run() {
    if (confirm && !window.confirm(confirm)) return;
    setBusy(true); setError('');
    try {await post(path, value); after?.();}
    catch (error) {setError(errorText(error));}
    finally {setBusy(false);}
  }
  return <div><button type="button" className={primary ? 'primary' : 'ghost'} onClick={() => void run()}
    disabled={!connected || busy}>{children}</button>{error && <p role="alert" className="error">{error}</p>}</div>;
}

function Dashboard({snapshot}: {snapshot: Snapshot}) {
  const {teams, connected, config} = snapshot.admin!;
  const lobby = snapshot.state === 'LOBBY';
  return <>
    <div className="page-title inline-title"><div><h1>{lobby ? 'Mission lobby' : 'Live operations'}</h1>
      <p>{teams.length} teams · {connected} connected participants</p></div><Timer snapshot={snapshot}/></div>
    <div className="row admin-controls">
      {lobby ? <>
        <AdminAction path="admin/control" value="start" primary>Start operation</AdminAction>
        <AdminAction path="admin/control" value="reset" confirm="Close the lobby and revoke all team codes?">Close lobby</AdminAction>
      </> : <>
        <AdminAction path="admin/control" value={snapshot.state === 'PAUSED' ? 'resume' : 'pause'} primary>
          {snapshot.state === 'PAUSED' ? 'Resume operation' : 'Pause operation'}
        </AdminAction>
        <AdminAction path="admin/control" value="end" confirm="End gameplay for all teams and publish results?">End game</AdminAction>
      </>}
    </div>
    <div className="result-grid">{teams.map(team => <AdminTeamCard key={team.id} team={team} lobby={lobby}/>)}</div>
    <Scoreboard snapshot={snapshot}/>
    <section className="panel"><h2>Scoring configuration</h2>
      <dl className="breakdown points-summary">{Object.entries(scoringLabels).map(([id, label]) =>
        <div key={id}><dt>{label}</dt><dd>{config.scoring[id as keyof Config['scoring']]}</dd></div>)}</dl>
    </section>
  </>;
}

function AdminTeamCard({team, lobby}: {team: AdminTeam; lobby: boolean}) {
  return <section className="panel admin-team">
    <div className="panel-head"><h2>{team.name}</h2><span className="score">{team.score} pts</span></div>
    <p className="eyebrow">Channel {team.frequency} / {team.cipher}</p>
    {lobby && <p className="team-code">Team code <strong>{team.code}</strong></p>}
    <p>{team.index}/{team.total} words · {teamStatus(team)}</p>
    <progress value={team.index} max={team.total} aria-label={team.name + ' mission progress'}/>
    <p><span className="indicator" data-on={team.senderConnected}>{team.senderConnected ? 'Operator online' : team.senderTaken ? 'Operator reconnecting' : 'Operator slot open'}</span></p>
    <details><summary>Team details</summary>
      {!lobby && <p>Team code <strong className="mono">{team.code}</strong></p>}
      <ol className="orders-list">{team.mission.map((word, index) => <li data-done={index < team.index}
        aria-current={index === team.index ? 'step' : undefined} key={index}>{index < team.index ? '✓ ' : ''}{word}</li>)}</ol>
      {team.mission[team.index] && <p>Next word <strong>{team.mission[team.index]}</strong></p>}
      <p>{team.intercepted} successful interceptions</p>
      <ScoreBreakdown team={team}/>
      {team.members.length > 0 && <div className="members"><h3>Participants</h3>
        {team.members.map((member, i) => <div className="member" key={member.id}><span>Player {i + 1} · {member.role.toLowerCase()} · {member.connected ? 'online' : 'offline'}</span>
          <AdminAction path="admin/remove" value={member.id} confirm={'Remove this participant from ' + team.name + '?'}>Remove</AdminAction></div>)}</div>}
    </details>
  </section>;
}
