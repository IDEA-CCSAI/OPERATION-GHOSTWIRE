import {Link, NavLink, Outlet} from 'react-router-dom';
import type {Snapshot, TeamBoard} from '../../shared/protocol.ts';
import {useLive} from './network';

export function Signal({className = ''}: {className?: string}) {
  return <svg className={className} width="28" height="25" viewBox="0 0 32 24" fill="none" aria-hidden="true">
    <path d="M1 12h6l3-7 6 15L22 3l4 9h5" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round"/>
  </svg>;
}
export function Layout() {
  const {snapshot, connected} = useLive();
  return <div className="site">
    <header className="site-header">
      <div className="frame topbar">
        <Link to="/" className="brand"><span className="brand-icon"><Signal /></span><span>GHOSTWIRE<small>RADIO OPERATIONS</small></span></Link>
        <nav aria-label="Primary"><NavLink to="/practice">Practice</NavLink><NavLink to="/mission">Mission</NavLink></nav>
        <span className="indicator network" data-on={connected}>{connected ? 'HQ online' : 'HQ offline'}</span>
      </div>
    </header>
    <main className="frame"><Outlet /></main>
    <footer className="frame footer"><span>OPERATION GHOSTWIRE <span aria-hidden="true">/</span> MORSE CODE WORKSHOP</span><Link to="/admin">{snapshot?.admin ? 'HQ console' : 'Game master'}</Link></footer>
  </div>;
}

export function Home() {
  const {snapshot, connected} = useLive();
  const state = !connected ? 'HQ Offline' : {
    CONFIGURING: 'Awaiting orders', LOBBY: 'Lobby open', ACTIVE: 'Operation active', PAUSED: 'Operation paused', FINISHED: 'Results available',
  }[snapshot?.state ?? 'CONFIGURING'];
  return <div className="home">
    <section className="hero">
      <div className="hero-copy">
        <p className="eyebrow"><span className="red-pip"/> FIELD COMMUNICATIONS WORKSHOP</p>
        <h1><span>OPERATION</span> GHOSTWIRE</h1>
        <p className="hero-description">Build a Morse controller, transmit coded orders, and scan the airwaves for rival signals.</p>
        <div className="hero-actions"><Link to="/mission" className="button primary">Enter Operation <span aria-hidden="true">↗</span></Link>
          <Link to="/practice" className="button ghost">Practice Morse Code</Link></div>
      </div>
      <div className="hero-picture">
        <img src="/field-operator-1.jpg" alt="Illustrated field radio operator from the GhostWire event poster"/>
        <svg viewBox="0 0 400 400" className="range-finder" aria-hidden="true">
          <circle cx="200" cy="200" r="113"/><circle cx="200" cy="200" r="81"/><circle cx="200" cy="200" r="43"/>
          <path d="M200 72v32m0 192v32M72 200h32m192 0h32 M200 187v26m-13-13h26"/>
        </svg>
        <span className="picture-label"><Signal /> FIELD RADIO / GHOSTWIRE</span>
      </div>
    </section>
    <div className="home-status"><span className="indicator" data-on={connected}>{state}</span><span className="wave" aria-hidden="true">{Array.from({length: 32}, (_, i) => <i key={i} style={{height: 4 + (i * 17 % 23)}} />)}</span><span>MORSE / VIRTUAL RADIO</span></div>
    <section className="mode-grid" aria-label="Workshop modes">
      <Link to="/practice" className="mode panel"><span className="mode-icon" aria-hidden="true">· −</span><div><h2>Practice frequency</h2><p>Learn the controls, test your ESP32, and look up any Morse letter.</p></div><span aria-hidden="true">↗</span></Link>
      <Link to="/mission" className="mode panel"><span className="mode-icon"><Signal/></span><div><h2>Mission frequency</h2><p>Join your team as a radio operator or intelligence agent.</p></div><span aria-hidden="true">↗</span></Link>
    </section>
  </div>;
}

export function Timer({snapshot}: {snapshot: Snapshot}) {
  const seconds = Math.ceil(snapshot.remaining / 1000);
  return <div className="timer" aria-label="Time remaining">
    <span>{snapshot.state === 'PAUSED' ? 'Operation paused' : 'Time remaining'}</span>
    <strong>{String(Math.floor(seconds / 60)).padStart(2, '0')}:{String(seconds % 60).padStart(2, '0')}</strong>
  </div>;
}
export function teamStatus(team: TeamBoard, finished = false) {
  if (team.secured) return 'Secured';
  if (team.completed) return team.compromised ? 'Completed · Compromised' : 'Completed';
  if (team.compromised) return finished ? 'Incomplete · Compromised' : 'Compromised';
  return finished ? 'Incomplete' : 'In progress';
}
export function Scoreboard({snapshot}: {snapshot: Snapshot}) {
  if (!snapshot.board.length) return null;
  return <section className="panel scoreboard"><h2>Team scoreboard</h2>
    <div className="table-scroll"><table><thead><tr><th scope="col">Team</th><th scope="col">Points</th><th scope="col">Words</th><th scope="col">Status</th></tr></thead>
      <tbody>{snapshot.board.map(team => <tr key={team.id}>
        <th scope="row">{team.name}</th><td className="mono">{team.score}</td><td className="mono">{team.index}/{team.total}</td>
        <td className={team.compromised ? 'danger-text' : team.secured ? 'success' : ''}>{teamStatus(team, snapshot.state === 'FINISHED')}</td>
      </tr>)}</tbody>
    </table></div>
  </section>;
}

export function Briefing({heading, body}: {heading: string; body: string}) {
  return <section className="panel briefing"><Signal/><h1>{heading}</h1><p>{body}</p><Link className="button ghost" to="/practice">Practice Morse Code</Link></section>;
}
