import {z} from 'zod';
import {radioEvents, type Cipher, type RadioEvent} from './morse.ts';

const integer = (minimum: number, maximum: number) => z.number().int().min(minimum).max(maximum);
export const scoringDefaults = {word: 10, completion: 50, intelligence: 15, compromise: 40, penalty: -40, secured: 30};
export const scoringLabels: Record<keyof typeof scoringDefaults, string> = {
  word: 'Word transmitted', completion: 'Mission completed', intelligence: 'Correct interception',
  compromise: 'Enemy mission compromised', penalty: 'Own mission compromised', secured: 'Mission secured',
};
export const defaultConfig = {
  teamCount: 3, teamNames: [], minChannel: 1, maxChannel: 20, words: 10, minutes: 20, threshold: 4,
  cipher: 'Random', visibility: 10, submissionWindow: 40, lateJoin: true, audio: true, scoring: scoringDefaults,
} satisfies Config;
export const configSchema = z.object({
  teamCount: integer(2, 6), teamNames: z.array(z.string().trim().max(24)).max(6),
  minChannel: integer(1, 999), maxChannel: integer(1, 999), words: integer(2, 30),
  minutes: integer(1, 180), threshold: integer(1, 29),
  cipher: z.enum(['Random', 'Atbash', 'Reverse Word']), visibility: integer(3, 120),
  submissionWindow: integer(3, 300).default(40),
  lateJoin: z.boolean(), audio: z.boolean(),
  scoring: z.object({
    word: integer(0, 10000), completion: integer(0, 10000), intelligence: integer(0, 10000),
    compromise: integer(0, 10000), penalty: integer(-10000, 0), secured: integer(0, 10000),
  }),
}).superRefine((config, ctx) => {
  if (config.maxChannel - config.minChannel + 1 < config.teamCount)
    ctx.addIssue({code: 'custom', path: ['maxChannel'], message: 'Provide one distinct channel per team.'});
  if (config.threshold >= config.words)
    ctx.addIssue({code: 'custom', path: ['threshold'], message: 'Compromise threshold must be lower than the mission word count.'});
  const names = teamNames(config).map(name => name.toLowerCase());
  if (new Set(names).size !== names.length)
    ctx.addIssue({code: 'custom', path: ['teamNames'], message: 'Team names must be unique.'});
});
export type Config = z.infer<typeof configSchema>;
export const callSigns = ['Alpha', 'Bravo', 'Charlie', 'Delta', 'Echo', 'Foxtrot'];
export function teamNames(config: Config) {
  return callSigns.slice(0, config.teamCount).map((name, i) => config.teamNames[i]?.trim() || name);
}

const alphabetic = z.string().trim().regex(/^[A-Za-z]{1,40}$/, 'Enter one alphabetic word.').transform(word => word.toUpperCase());
const lease = z.uuid();
export const actionSchemas = {
  join: z.string().regex(/^\d{4}$/, 'Enter the four-digit team code.'),
  login: z.string().min(1).max(1024),
  role: z.enum(['NONE', 'SENDER', 'DECODER']),
  tune: integer(1, 999),
  send: z.object({index: integer(0, 29), word: alphabetic, lease}),
  morse: z.object({event: z.enum(radioEvents), lease, index: integer(0, 29)}),
  heartbeat: lease,
  intelligence: z.object({id: z.uuid(), answer: alphabetic, suspectedTeamId: z.uuid()}),
  admin: z.enum(['start', 'pause', 'resume', 'end', 'reset']),
  remove: z.uuid(),
};
export type State = 'CONFIGURING' | 'LOBBY' | 'ACTIVE' | 'PAUSED' | 'FINISHED';
export type Role = z.infer<typeof actionSchemas.role>;
type Points = keyof typeof scoringDefaults;
export type Score = Record<Points, number>;
export type TeamBoard = {
  id: string; name: string; index: number; total: number; score: number;
  compromised: boolean; completed: boolean; secured: boolean;
};
export type TeamResult = TeamBoard & {
  frequency: number; cipher: Cipher; mission: string[]; intercepted: number; breakdown: Score;
};
export type AdminTeam = TeamResult & {
  code: string; senderTaken: boolean; senderConnected: boolean; members: {id: string; role: Role; connected: boolean}[];
};
export type TransmissionView = {
  id: string; ciphertext?: string; mine: boolean; attempted: boolean; eligible: boolean;
  visibilityRemaining: number; submissionRemaining: number;
};
export type IntelligenceResult =
  | {outcome: 'correct'; points: number}
  | {outcome: 'wrong-team' | 'wrong-word'; points: 0};
export type Snapshot = {
  gameId: string; state: State; remaining: number; joinable: boolean; endedEarly: boolean; board: TeamBoard[];
  player?: {
    role: Role; team: TeamBoard; frequency: number; senderTaken: boolean; teammates: number; lease?: string;
    sender?: {mission: string[]; cipher: Cipher; lease: string}; range: [number, number]; audio: boolean;
    channel: number | null; transmissions: TransmissionView[];
  };
  admin?: {teams: AdminTeam[]; config: Config; connected: number};
  results?: TeamResult[];
};
export type Reply<T = void> = {ok: true; value: T} | {ok: false; error: string};
type Ack<T> = (reply: Reply<T>) => void;
export interface ServerEvents {
  snapshot: (snapshot: Snapshot) => void;
  'radio:morse': (channel: number, event: RadioEvent) => void;
}
export interface ClientEvents {
  'player:role': (role: Role, ack: Ack<void>) => void;
  'player:heartbeat': (lease: string) => void;
  'sender:morse': (payload: z.input<typeof actionSchemas.morse>) => void;
  'sender:send': (payload: z.input<typeof actionSchemas.send>, ack: Ack<void>) => void;
  'decoder:tune': (channel: number, ack: Ack<void>) => void;
  'decoder:intelligence': (payload: z.input<typeof actionSchemas.intelligence>, ack: Ack<IntelligenceResult>) => void;
}
