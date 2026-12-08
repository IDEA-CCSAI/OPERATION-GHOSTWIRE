import {randomInt, randomUUID} from 'node:crypto';
import {cipherWord, type Cipher} from '../shared/morse.ts';
import {
  actionSchemas, configSchema, defaultConfig, scoringDefaults, teamNames,
  type Config, type IntelligenceResult, type Role, type Score, type Snapshot, type State, type TeamBoard, type TeamResult,
  type TransmissionView,
} from '../shared/protocol.ts';
import type {z} from 'zod';

export class GameError extends Error {}
function requireGame(condition: unknown, message: string): asserts condition {
  if (!condition) throw new GameError(message);
}

type Lease = {owner: string; key: string; expires: number};
type Team = {
  id: string; name: string; code: string; frequency: number; cipher: Cipher; mission: string[];
  index: number; compromised: boolean; breakdown: Score; intercepted: number; lease?: Lease;
};
type Player = {id: string; team: Team; role: Role; expires: number};
export const playerSessionMs = 12 * 60 * 60_000;
type Transmission = {
  id: string; team: Team; index: number; ciphertext: string; visibleUntil: number; submitUntil: number;
  attempts: Set<string>; interceptedBy: Set<string>;
};

const segments = [
  ['RADIO CHECK AT DAWN', 'KEEP THE LINE CLEAR', 'RELAY THE NEXT SIGNAL'],
  ['MEET THE CREW AT BASE', 'LOG THE GREEN SIGNAL', 'WAIT BESIDE THE ROAD'],
  ['CHECK THE MAP AT CAMP', 'MARK THE NORTH TRAIL', 'READ THE FIELD NOTES'],
  ['SIGNAL THE EAST POST', 'TUNE THE SPARE RADIO', 'CHECK IN AFTER DARK'],
  ['REPORT TO THE HILL POST', 'NOTE THE AMBER LIGHT', 'SEND A BRIEF REPLY'],
  ['VISIT THE WEST TOWER', 'TAKE THE SHORT ROUTE', 'SIGN OFF AT DUSK'],
];

export function makeMissions(teamCount: number, words: number) {
  const offset = randomInt(0, segments.length);
  return Array.from({length: teamCount}, (_, index) => {
    const phrases = segments[(index + offset) % segments.length].join(' ').split(' ');
    return Array.from({length: words}, (_, position) => phrases[position % phrases.length]);
  });
}

export class Game {
  id: string = randomUUID();
  state: State = 'CONFIGURING';
  config: Config = structuredClone(defaultConfig);
  endedEarly = false;
  private teams: Team[] = [];
  private players = new Map<string, Player>();
  private transmissions = new Map<string, Transmission>();
  private hits = new Map<string, Set<number>>();
  private deadline = 0;
  private pausedAt = 0;
  private remaining = 0;

  constructor(private readonly now = Date.now, private readonly leaseMs = 15_000) {}

  tick() {
    const time = this.now();
    if (this.state === 'ACTIVE' && time >= this.deadline) this.finish(false);
    for (const [token, player] of this.players) {
      if (player.expires > time) continue;
      if (player.team.lease?.owner === token) this.release(player.team);
      this.players.delete(token);
    }
    for (const team of this.teams) {
      if (team.lease && team.lease.expires <= time) this.release(team);
    }
    const radioTime = this.state === 'PAUSED' ? this.pausedAt : time;
    for (const [id, transmission] of this.transmissions) {
      if (Math.max(transmission.visibleUntil, transmission.submitUntil) <= radioTime) this.transmissions.delete(id);
    }
  }

  open(config: unknown) {
    requireGame(this.state === 'CONFIGURING', 'Settings are frozen. End and reset the operation first.');
    this.config = configSchema.parse(config);
    const channels = Array.from({length: this.config.maxChannel - this.config.minChannel + 1}, (_, i) => this.config.minChannel + i);
    const codes = new Set<string>();
    const missions = makeMissions(this.config.teamCount, this.config.words);
    this.teams = teamNames(this.config).map((name, index) => {
      let code: string;
      do code = String(randomInt(10000)).padStart(4, '0'); while (codes.has(code));
      codes.add(code);
      const frequency = channels.splice(randomInt(channels.length), 1)[0];
      const cipher = this.config.cipher === 'Random' ? (randomInt(2) ? 'Atbash' : 'Reverse Word') : this.config.cipher;
      return {
        id: randomUUID(), name, code, frequency, cipher, mission: missions[index], index: 0, compromised: false,
        breakdown: {word: 0, completion: 0, intelligence: 0, compromise: 0, penalty: 0, secured: 0}, intercepted: 0,
      };
    });
    this.remaining = this.config.minutes * 60_000;
    this.state = 'LOBBY';
  }

  control(action: z.infer<typeof actionSchemas.admin>) {
    this.tick();
    switch (action) {
      case 'start':
        requireGame(this.state === 'LOBBY', 'Open the lobby first.');
        this.deadline = this.now() + this.remaining;
        this.state = 'ACTIVE';
        break;
      case 'pause':
        requireGame(this.state === 'ACTIVE', 'The operation is not active.');
        this.pausedAt = this.now();
        this.remaining = Math.max(0, this.deadline - this.pausedAt);
        this.state = 'PAUSED';
        break;
      case 'resume':
        requireGame(this.state === 'PAUSED', 'The operation is not paused.');
        const pauseDuration = this.now() - this.pausedAt;
        for (const transmission of this.transmissions.values()) {
          transmission.visibleUntil += pauseDuration;
          transmission.submitUntil += pauseDuration;
        }
        this.deadline = this.now() + this.remaining;
        this.state = 'ACTIVE';
        break;
      case 'end':
        requireGame(this.state === 'ACTIVE' || this.state === 'PAUSED', 'Start the operation before ending it.');
        this.finish(true);
        break;
      case 'reset':
        requireGame(this.state !== 'CONFIGURING', 'The operation has already been reset.');
        this.id = randomUUID();
        this.state = 'CONFIGURING';
        this.endedEarly = false;
        this.remaining = this.deadline = this.pausedAt = 0;
        this.teams = [];
        this.players.clear();
        this.transmissions.clear();
        this.hits.clear();
        break;
    }
  }

  private finish(early: boolean) {
    if (this.state === 'ACTIVE') this.remaining = Math.max(0, this.deadline - this.now());
    this.endedEarly = early;
    this.state = 'FINISHED';
    this.transmissions.clear();
    for (const team of this.teams) this.release(team);
  }

  private release(team: Team) {
    if (!team.lease) return;
    const owner = this.players.get(team.lease.owner);
    if (owner) owner.role = 'NONE';
    team.lease = undefined;
  }

  private get joinable() {
    return this.state === 'LOBBY' || (this.config.lateJoin && (this.state === 'ACTIVE' || this.state === 'PAUSED'));
  }

  join(code: string, token: string, previousToken = '') {
    this.tick();
    requireGame(this.joinable, 'Headquarters is not accepting new participants.');
    const team = this.teams.find(candidate => candidate.code === code);
    requireGame(team, 'That team code was not recognized.');
    const existing = this.players.get(previousToken);
    if (existing) {
      requireGame(existing.team === team, 'This browser already belongs to another team.');
      existing.expires = this.now() + playerSessionMs;
      return previousToken;
    }
    requireGame(this.players.size < 120, 'The operation is at capacity.');
    const id = randomUUID();
    this.players.set(token, {id, team, role: 'NONE', expires: this.now() + playerSessionMs});
    return token;
  }

  remove(id: string) {
    const entry = [...this.players].find(([, player]) => player.id === id);
    requireGame(entry, 'This participant has already left.');
    this.leave(entry[0]);
  }

  leave(token: string) {
    const player = this.players.get(token);
    if (player?.team.lease?.owner === token) this.release(player.team);
    this.players.delete(token);
  }

  role(token: string, role: Role) {
    const player = this.player(token);
    requireGame(['LOBBY', 'ACTIVE', 'PAUSED'].includes(this.state), 'Roles are unavailable right now.');
    const {team} = player;
    if (role === 'SENDER') {
      requireGame(!team.lease || team.lease.owner === token, 'The radio operator slot is occupied.');
      team.lease ??= {owner: token, key: randomUUID(), expires: this.now() + this.leaseMs};
    } else if (team.lease?.owner === token) {
      this.release(team);
    }
    player.role = role;
  }

  private player(token: string) {
    this.tick();
    const player = this.players.get(token);
    requireGame(player, 'Join a team to continue.');
    return player;
  }

  private sender(token: string, key: string) {
    const player = this.player(token);
    const lease = player.team.lease;
    requireGame(player.role === 'SENDER' && lease?.owner === token && lease.key === key, 'Your radio operator reservation is no longer valid.');
    return {team: player.team, lease};
  }

  heartbeat(token: string, key: string) {
    this.sender(token, key).lease.expires = this.now() + this.leaseMs;
  }

  canTune(token: string, channel: number) {
    requireGame(this.player(token).role === 'DECODER', 'Choose the intelligence agent role first.');
    requireGame(channel >= this.config.minChannel && channel <= this.config.maxChannel, 'Channel is outside the configured range.');
    requireGame(this.state === 'ACTIVE' || this.state === 'PAUSED', 'The receiver is unavailable right now.');
  }

  radio(token: string, key: string, index: number) {
    const {team} = this.sender(token, key);
    requireGame(this.state === 'ACTIVE' && team.index === index && index < team.mission.length, 'Transmission is unavailable.');
    return this.config.audio ? team.frequency : null;
  }

  send(token: string, key: string, index: number, word: string) {
    const {team} = this.sender(token, key);
    requireGame(this.state === 'ACTIVE', 'Wait for headquarters to activate the operation.');
    requireGame(team.index === index && index < team.mission.length, 'The requested word position is no longer current.');
    requireGame(word === team.mission[index], 'The submitted word does not match your orders.');
    const id = randomUUID();
    const time = this.now();
    this.transmissions.set(id, {
      id, team, index, ciphertext: cipherWord(word, team.cipher),
      visibleUntil: time + this.config.visibility * 1000,
      submitUntil: time + this.config.submissionWindow * 1000,
      attempts: new Set(), interceptedBy: new Set(),
    });
    team.index++;
    this.award(team, 'word');
    if (team.index === team.mission.length) {
      this.award(team, 'completion');
      if (!team.compromised) this.award(team, 'secured');
    }
  }

  claim(token: string, channel: number | null, id: string, answer: string, suspectedTeamId: string): IntelligenceResult {
    const player = this.player(token);
    requireGame(this.state === 'ACTIVE' && player.role === 'DECODER', 'Intelligence submission is unavailable.');
    const tx = this.transmissions.get(id);
    requireGame(tx && tx.team.frequency === channel, 'That transmission is no longer available on this channel.');
    const time = this.now();
    requireGame(tx.submitUntil > time, 'The intelligence submission deadline has passed.');
    const attacker = player.team;
    const defender = tx.team;
    requireGame(attacker !== defender, 'Submit enemy transmissions only.');
    requireGame(tx.visibleUntil > time || tx.interceptedBy.has(attacker.id), 'Your team missed this interception.');
    requireGame(defender.index < defender.mission.length, 'That mission is complete and closed to intelligence claims.');
    requireGame(!tx.attempts.has(attacker.id), 'Your team has already submitted a guess.');
    requireGame(this.teams.some(team => team.id === suspectedTeamId && team !== attacker), 'Choose an enemy team.');
    tx.attempts.add(attacker.id);
    if (suspectedTeamId !== defender.id) return {outcome: 'wrong-team', points: 0};
    if (answer !== defender.mission[tx.index]) return {outcome: 'wrong-word', points: 0};
    this.award(attacker, 'intelligence');
    attacker.intercepted++;
    const key = attacker.id + ':' + defender.id;
    const positions = this.hits.get(key) ?? new Set<number>();
    this.hits.set(key, positions);
    positions.add(tx.index);
    if (!defender.compromised && positions.size >= this.config.threshold) {
      defender.compromised = true;
      this.award(attacker, 'compromise');
      this.award(defender, 'penalty');
      return {outcome: 'correct', points: this.config.scoring.intelligence + this.config.scoring.compromise};
    }
    return {outcome: 'correct', points: this.config.scoring.intelligence};
  }

  private award(team: Team, points: keyof typeof scoringDefaults) {
    team.breakdown[points] += this.config.scoring[points];
  }

  private board(team: Team): TeamBoard {
    const completed = team.index === team.mission.length;
    return {
      id: team.id, name: team.name, index: team.index, total: team.mission.length,
      score: Object.values(team.breakdown).reduce((sum, points) => sum + points, 0),
      compromised: team.compromised, completed, secured: completed && !team.compromised,
    };
  }

  private result(team: Team): TeamResult {
    return {
      ...this.board(team), cipher: team.cipher, frequency: team.frequency, mission: team.mission,
      intercepted: team.intercepted, breakdown: {...team.breakdown},
    };
  }

  private receiveTransmissions(team: Team, channel: number | null, time: number): TransmissionView[] {
    if (channel === null) return [];
    const received: TransmissionView[] = [];
    for (const tx of this.transmissions.values()) {
      if (tx.team.frequency !== channel) continue;
      const visible = tx.visibleUntil > time;
      const mine = tx.team === team;
      if (visible && !mine) tx.interceptedBy.add(team.id);
      if (!visible && !tx.interceptedBy.has(team.id)) continue;
      received.push({
        id: tx.id, ...(visible ? {ciphertext: tx.ciphertext} : {}), mine,
        attempted: tx.attempts.has(team.id),
        eligible: !mine && tx.submitUntil > time && tx.team.index < tx.team.mission.length,
        visibilityRemaining: Math.max(0, tx.visibleUntil - time),
        submissionRemaining: Math.max(0, tx.submitUntil - time),
      });
    }
    return received.reverse();
  }

  snapshot(token: string, admin: boolean, channel: number | null, connected: ReadonlySet<string>): Snapshot {
    this.tick();
    const radioTime = this.state === 'PAUSED' ? this.pausedAt : this.now();
    const snapshot: Snapshot = {
      gameId: this.id, state: this.state, joinable: this.joinable, endedEarly: this.endedEarly,
      remaining: this.state === 'ACTIVE' ? Math.max(0, this.deadline - this.now()) : this.remaining,
      board: this.teams.map(team => this.board(team)).sort((a, b) => b.score - a.score),
    };
    if (this.state === 'FINISHED') snapshot.results = this.teams.map(team => this.result(team));
    if (admin) {
      snapshot.admin = {
        config: this.config, connected: [...connected].filter(id => this.players.has(id)).length,
        teams: this.teams.map(team => ({
          ...this.result(team), code: team.code, senderTaken: !!team.lease,
          senderConnected: !!team.lease && connected.has(team.lease.owner),
          members: [...this.players.values()].filter(player => player.team === team)
            .map(player => ({id: player.id, role: player.role, connected: connected.has(player.id)})),
        })),
      };
    }
    const player = this.players.get(token);
    if (!player) return snapshot;
    const {team, role} = player;
    const tuned = role === 'DECODER' && ['ACTIVE', 'PAUSED'].includes(this.state) ? channel : null;
    snapshot.player = {
      role, team: this.board(team), frequency: team.frequency, senderTaken: !!team.lease,
      teammates: [...this.players.values()].filter(member => member.team === team && connected.has(member.id)).length,
      range: [this.config.minChannel, this.config.maxChannel], audio: this.config.audio, channel: tuned,
      transmissions: this.receiveTransmissions(team, tuned, radioTime),
    };
    if (team.lease?.owner === token) {
      snapshot.player.lease = team.lease.key;
      if (this.state === 'ACTIVE' || this.state === 'PAUSED')
        snapshot.player.sender = {mission: team.mission, cipher: team.cipher, lease: team.lease.key};
    }
    return snapshot;
  }
}
