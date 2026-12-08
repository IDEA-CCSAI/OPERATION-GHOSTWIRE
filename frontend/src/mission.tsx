import {useCallback, useEffect, useRef, useState, type FormEvent} from 'react';
import {Link, Navigate, useLocation, useNavigate} from 'react-router-dom';
import {scoringLabels, type IntelligenceResult, type Role, type Snapshot, type TeamResult, type TransmissionView} from '../../shared/protocol.ts';
import type {RadioEvent} from '../../shared/morse.ts';
import {useRadioAudio} from './audio';
import {IntelligenceDialog, IntelligenceToast} from './intelligence';
import {Briefing, Scoreboard, Timer, teamStatus} from './layout';
import {errorText, post, refreshSession, socket, unpack, useLive} from './network';
import {AudioControls, CipherReference, MorseConsole} from './radio';

type Player = NonNullable<Snapshot['player']>;
const rolePages: Record<Role, string> = {SENDER: '/mission/sender', DECODER: '/mission/decoder', NONE: '/mission/team'};

export function Mission() {
  const {pathname} = useLocation();
  const {snapshot, connected} = useLive();
  if (!snapshot) return <Briefing heading="Awaiting orders from headquarters" body="Connecting to the game server. Practice is available while you wait." />;
  if (snapshot.state === 'CONFIGURING') {
    if (pathname !== '/mission') return <Navigate to="/mission" replace />;
    return <Briefing heading="Awaiting orders from headquarters" body="Mission entry opens when the game master opens the lobby." />;
  }
  if (snapshot.state === 'FINISHED') {
    if (pathname !== '/mission/results') return <Navigate to="/mission/results" replace />;
    return <><div className="page-nav row">
      <Link className="button ghost" to="/">Back to home</Link>
      {snapshot.player && <LeaveTeam joinable={snapshot.joinable}/>}
    </div><Results snapshot={snapshot}/></>;
  }
  if (!snapshot.player) {
    if (!snapshot.joinable) return <Briefing heading="The operation is underway" body="Team entry is closed. You can still use the training frequency." />;
    if (pathname !== '/mission/join') return <Navigate to="/mission/join" replace />;
    return <Join connected={connected}/>;
  }
  const {player} = snapshot;
  const teamPage = pathname === '/mission/team';
  const landing = snapshot.state === 'LOBBY' ? rolePages.NONE : rolePages[player.role];
  if (!teamPage && pathname !== landing) return <Navigate to={landing} replace />;
  return <>
    <div className="page-nav row">{teamPage ? <>
      <Link className="button ghost" to="/">Back to home</Link>
      <LeaveTeam joinable={snapshot.joinable}/>
    </> : <Link className="button ghost" to={rolePages.NONE}>Back to team briefing</Link>}</div>
    <div className="page-title inline-title"><div><p className="eyebrow">{player.team.name} / CHANNEL {player.frequency}</p>
      <h1>{pathname === '/mission/sender' ? 'Radio operator' : pathname === '/mission/decoder' ? 'Intelligence agent' : 'Team briefing'}</h1></div>
      <Timer snapshot={snapshot} />
    </div>
    {!connected && <p role="status" className="notice">Connection lost. Reconnecting to headquarters…</p>}
    {snapshot.state === 'PAUSED' && <p role="status" className="notice">Headquarters has paused the operation.</p>}
    <TeamSummary player={player}/>
    {pathname === '/mission/sender' && player.sender ? <Sender player={player} snapshot={snapshot} />
      : pathname === '/mission/decoder' ? <Decoder player={player} snapshot={snapshot} />
      : <Team player={player} snapshot={snapshot}/>}
    <Scoreboard snapshot={snapshot} />
  </>;
}

function Join({connected}: {connected: boolean}) {
  const [code, setCode] = useState('');
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  async function join(event: FormEvent) {
    event.preventDefault();
    setBusy(true);
    setError('');
    try { await post('join', code); refreshSession(); } catch (error) { setError(errorText(error)); setBusy(false); }
  }
  return <section className="panel form-card"><p className="eyebrow">Mission access</p><h1>Join your team</h1>
    <p>Ask the game master for your team’s four-digit code.</p>
    <form onSubmit={join}><label>Team code<input autoFocus className="code-input" inputMode="numeric" pattern="[0-9]{4}" autoComplete="off"
      maxLength={4} required value={code} onChange={event => setCode(event.target.value.replace(/\D/g, ''))}/></label>
      {error && <p role="alert" className="error">{error}</p>}
      <button className="primary" disabled={!connected || busy}>Join team</button>
    </form>
  </section>;
}

function TeamSummary({player}: {player: Player}) {
  return <div className="team-summary">
    <span><b>{player.team.score}</b> points</span><span><b>{player.team.index}/{player.team.total}</b> words transmitted</span>
    <span><b>{player.teammates}</b> teammates online</span><span>{teamStatus(player.team)}</span>
  </div>;
}
function RoleButton({role, children, disabled, openConsole}: {role: Role; children: string; disabled?: boolean; openConsole?: boolean}) {
  const {connected} = useLive();
  const navigate = useNavigate();
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  async function change() {
    setBusy(true);
    setError('');
    try {
      unpack(await socket.timeout(3500).emitWithAck('player:role', role));
      if (openConsole) navigate(rolePages[role]);
    }
    catch (error) { setError(errorText(error)); }
    finally {setBusy(false);}
  }
  return <div><button className={role === 'NONE' ? 'ghost' : 'primary'} type="button" disabled={!connected || disabled || busy}
    onClick={() => void change()}>{children}</button>{error && <p role="alert" className="error">{error}</p>}</div>;
}
function Team({player, snapshot}: {player: Player; snapshot: Snapshot}) {
  const waitingForStart = useRef(snapshot.state === 'LOBBY');
  const inLobby = snapshot.state === 'LOBBY';
  useEffect(() => {
    if (!inLobby) waitingForStart.current = false;
  }, [inLobby]);
  if (!inLobby && waitingForStart.current && player.role !== 'NONE')
    return <Navigate to={rolePages[player.role]} replace />;
  return <>
    {inLobby && <p className="notice">Choose a role and wait for headquarters to start the operation.</p>}
    <div className="two-col">
      <section className="panel"><h2>Radio operator</h2><p>Use Morse to transmit your team’s assigned words. Each team has one operator.</p>
        {player.role === 'SENDER' ? <div className="row">
          {snapshot.state !== 'LOBBY' && <Link className="button primary" to="/mission/sender">Open radio console</Link>}
          <RoleButton role="NONE">Release sender role</RoleButton></div>
          : <RoleButton role="SENDER" disabled={player.senderTaken} openConsole={!inLobby}>{player.senderTaken ? 'Operator slot occupied' : 'Become radio operator'}</RoleButton>}
      </section>
      <section className="panel"><h2>Intelligence agent</h2><p>Scan channels, intercept enemy ciphertext, and submit decoded words.</p>
        {player.role === 'DECODER' ? <div className="row">
          {snapshot.state !== 'LOBBY' && <Link className="button primary" to="/mission/decoder">Open receiver</Link>}
          <RoleButton role="NONE">Leave decoder role</RoleButton></div>
          : <RoleButton role="DECODER" openConsole={!inLobby}>Become intelligence agent</RoleButton>}
      </section>
    </div>
  </>;
}

function LeaveTeam({joinable}: {joinable: boolean}) {
  const navigate = useNavigate();
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  async function leave() {
    const note = joinable ? 'You’ll need a team code to join again.' : 'Team entry is closed for this operation.';
    if (!window.confirm('Leave your team and release your role? ' + note)) return;
    setBusy(true);
    setError('');
    try {
      await post('leave');
      refreshSession();
      navigate('/', {replace: true});
    } catch (error) {
      setError(errorText(error));
      setBusy(false);
    }
  }
  return <div><button className="ghost" type="button" disabled={busy} onClick={() => void leave()}>
    {busy ? 'Leaving…' : 'Leave team'}
  </button>{error && <p className="error" role="alert">{error}</p>}</div>;
}

function Sender({player, snapshot}: {player: Player; snapshot: Snapshot}) {
  const {connected, reconnects} = useLive();
  const {index, completed} = player.team;
  const {mission, cipher, lease} = player.sender!;
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  const expected = mission[index];
  const canSend = connected && snapshot.state === 'ACTIVE' && !completed;
  async function send(word: string) {
    setBusy(true);
    setError('');
    try { unpack(await socket.timeout(3500).emitWithAck('sender:send', {index, word, lease})); }
    catch (error) { setError(errorText(error)); }
    finally {setBusy(false);}
  }
  return <div className="two-col">
    <MorseConsole disabled={!canSend || busy} resetKey={lease + ':' + index + ':' + reconnects}
      onRadio={event => { if (player.audio && socket.connected) socket.emit('sender:morse', {event, lease, index}); }}>
      {input => <div className="console-actions"><div>
        <button type="button" className="primary" disabled={!canSend || busy || !!input.symbols || input.word !== expected}
          onClick={() => void send(input.word)}>{busy ? 'Sending…' : 'Send Word'}</button>
        {error && <p role="alert" className="error">{error}</p>}
      </div><RoleButton role="NONE">Release sender role</RoleButton></div>}
    </MorseConsole>
    <section className="panel orders"><p className="eyebrow">Classified orders · {cipher}</p>
      <h2>{completed ? 'Mission complete' : 'Next required word'}</h2>
      {!completed && <div className="target">{expected}</div>}
      <progress aria-label="Mission progress" value={index} max={mission.length}/>
      <ol className="orders-list">{mission.map((word, position) => <li key={position} data-done={position < index} aria-current={position === index ? 'step' : undefined}>
        {position < index && <span aria-label="Transmitted">✓ </span>}{word}</li>)}</ol>
      <details><summary>Morse alphabet</summary><div className="morse-compact"><CipherReference showMorse/></div></details>
    </section>
  </div>;
}

function Decoder({player, snapshot}: {player: Player; snapshot: Snapshot}) {
  const {connected} = useLive();
  const [min, max] = player.range;
  const [channel, setChannel] = useState<number>(() => {
    try {
      const saved = Number(sessionStorage.getItem('ghostwire:' + snapshot.gameId));
      if (saved >= min && saved <= max) return saved;
    } catch { /* Receiver works with browser storage disabled. */ }
    return min;
  });
  const [direct, setDirect] = useState(String(channel));
  const [selected, setSelected] = useState('');
  const [reportId, setReportId] = useState<string>();
  const [result, setResult] = useState<IntelligenceResult>();
  const [error, setError] = useState('');
  const [signal, setSignal] = useState(false);
  const audio = useRadioAudio(player.audio);
  const {enabled, unlock} = audio;
  const audioRef = useRef(audio.play);
  audioRef.current = audio.play;

  useEffect(() => {
    if (enabled && navigator.userActivation?.hasBeenActive) unlock();
  }, [enabled, unlock]);

  function unlockOnInteraction() {
    if (enabled) unlock();
  }

  useEffect(() => {
    if (!connected) return;
    let alive = true;
    void socket.timeout(3500).emitWithAck('decoder:tune', channel)
      .then(unpack).catch(cause => { if (alive) setError(errorText(cause)); });
    return () => { alive = false; };
  }, [channel, connected]);
  useEffect(() => {
    let timer: number | undefined;
    const onMorse = (frequency: number, event: RadioEvent) => {
      if (frequency !== channel) return;
      audioRef.current(event);
      setSignal(true);
      window.clearTimeout(timer);
      timer = window.setTimeout(() => setSignal(false), 350);
    };
    socket.on('radio:morse', onMorse);
    return () => { socket.off('radio:morse', onMorse); window.clearTimeout(timer); };
  }, [channel]);

  const transmissions = connected && player.channel === channel ? player.transmissions : [];
  const capture = transmissions.find(tx => tx.id === selected) ?? transmissions.find(tx => tx.eligible && !tx.attempted);
  const canGuess = snapshot.state === 'ACTIVE' && !!capture?.eligible && !capture.attempted && connected;
  const reported = transmissions.find(tx => tx.id === reportId);
  const unavailable = !connected ? 'Reconnect to headquarters to submit.'
    : snapshot.state !== 'ACTIVE' ? 'Wait for headquarters to resume the operation.'
    : !reported || reported.submissionRemaining === 0 ? 'The intelligence submission deadline has passed.'
    : reported.attempted ? 'Your team has already submitted a guess.'
    : !reported.eligible ? 'This mission has closed to intelligence claims.'
    : undefined;
  const dismissResult = useCallback(() => setResult(undefined), []);

  function tune(value: number) {
    setChannel(value); setDirect(String(value)); setSelected(''); setError(''); setSignal(false);
    try {sessionStorage.setItem('ghostwire:' + snapshot.gameId, String(value));} catch { /* Optional. */ }
  }
  return <div className="two-col" onClickCapture={unlockOnInteraction} onKeyDownCapture={unlockOnInteraction}>
    <section className="panel receiver"><div className="panel-head"><h2>Channel scanner</h2>
      <span className="indicator" data-on={signal || !!transmissions.length}>{signal ? 'Receiving Morse' : transmissions.length ? 'Ciphertext received' : 'No signal detected'}</span></div>
      <div className="tuner"><button aria-label="Previous channel" className="ghost" type="button" onClick={() => tune(channel === min ? max : channel - 1)}>←</button>
        <div className="screen"><small>Channel</small><strong>{String(channel).padStart(2, '0')}</strong></div>
        <button aria-label="Next channel" className="ghost" type="button" onClick={() => tune(channel === max ? min : channel + 1)}>→</button></div>
      <form className="row tune-form" onSubmit={event => {event.preventDefault(); tune(Number(direct));}}>
        <label>Direct tuning <input type="number" min={min} max={max} required value={direct} onChange={event => setDirect(event.target.value)}/></label>
        <button type="submit" className="ghost">Tune</button>
      </form>
      {player.audio ? <AudioControls audio={audio}/> : <p className="hint">Headquarters has disabled live radio audio.</p>}
      <RoleButton role="NONE">Change role</RoleButton>
    </section>
    <section className="panel"><h2>Intelligence report</h2>
      {transmissions.length ? <div className="captures">{transmissions.map(tx =>
        <Capture key={tx.id} transmission={tx} selected={tx.id === capture?.id}
          onSelect={() => setSelected(tx.id)}/>)}</div>
        : <p>Scan other channels. Intercepted words appear here briefly when a team transmits.</p>}
      {transmissions.length > 0 && <button type="button" className="primary" disabled={!canGuess}
        onClick={() => setReportId(capture?.id)}>Decode</button>}
      {error && <p role="alert" className="error">{error}</p>}
    </section>
    {reportId && <IntelligenceDialog id={reportId} transmission={reported}
      teams={snapshot.board.filter(team => team.id !== player.team.id).sort((a, b) => a.name.localeCompare(b.name))}
      unavailable={unavailable} onClose={() => setReportId(undefined)}
      onResult={next => {setReportId(undefined); setResult(next);}}/>}
    <IntelligenceToast result={result} onDismiss={dismissResult}/>
    <CipherReference />
  </div>;
}
function Capture({transmission: tx, selected, onSelect}: {transmission: TransmissionView; selected: boolean; onSelect: () => void}) {
  return <button type="button" className="capture" aria-pressed={selected} onClick={onSelect}>
    <small>{tx.mine ? 'Own team' : tx.attempted ? 'Attempt used' : tx.submissionRemaining === 0 ? 'Submission closed'
      : !tx.eligible ? 'Mission closed' : 'Unknown sender'}</small>
    <strong>{tx.ciphertext ?? 'Ciphertext hidden'}</strong>
    <div className="capture-timers">
      {tx.ciphertext && <span>Visible {Math.ceil(tx.visibilityRemaining / 1000)}s</span>}
      <span>Submit {Math.ceil(tx.submissionRemaining / 1000)}s</span>
    </div>
  </button>;
}

export function ScoreBreakdown({team}: {team: TeamResult}) {
  return <dl className="breakdown">{Object.entries(scoringLabels).map(([key, label]) =>
    <div key={key}><dt>{label}</dt><dd>{team.breakdown[key as keyof TeamResult['breakdown']]}</dd></div>)}</dl>;
}

export function Results({snapshot}: {snapshot: Snapshot}) {
  const winners = snapshot.board.filter(team => team.score === snapshot.board[0]?.score);
  return <>
    <div className="page-title"><p className="eyebrow">Operation complete</p>
      <h1>{winners.length > 1 ? 'Draw' : (winners[0]?.name ?? '') + ' wins'}</h1>
      <p>{winners.length > 1 ? winners.map(team => team.name).join(', ') + ' tied with ' + winners[0].score + ' points. ' : ''}
        {snapshot.endedEarly ? 'The operation was terminated by headquarters.' : 'The mission timer expired.'}</p></div>
    <Scoreboard snapshot={snapshot}/>
    <div className="result-grid">{snapshot.results?.map(team =>
      <section className="panel" key={team.id}><h2>{team.name}</h2>
        <p className="eyebrow">Channel {team.frequency} · {team.cipher}</p>
        <p className="mission-text">{team.mission.join(' ')}</p>
        <p>{team.index}/{team.total} words sent · {team.intercepted} successful interceptions</p>
        <ScoreBreakdown team={team}/>
      </section>)}</div>
  </>;
}
