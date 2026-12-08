import assert from 'node:assert/strict';
import test from 'node:test';
import {Game, makeMissions} from '../backend/game.ts';
import {cipherWord, emptyInput, enter, type Command} from '../shared/morse.ts';
import {configSchema, defaultConfig, type Config} from '../shared/protocol.ts';
import {SerialLines} from '../frontend/src/serial.ts';

function fixture(timing: Partial<Pick<Config, 'visibility' | 'submissionWindow'>> = {}) {
  let time = 100;
  const game = new Game(() => time);
  const view = (who = '', channel: number | null = null) => game.snapshot(who, false, channel, new Set());
  const admin = () => game.snapshot('', true, null, new Set()).admin!;
  game.open({...defaultConfig, words: 4, threshold: 2, visibility: 3, ...timing});
  const [alpha, bravo, charlie] = admin().teams;
  game.join(alpha.code, 'sender');
  game.join(alpha.code, 'backup');
  game.join(bravo.code, 'spy');
  game.join(charlie.code, 'other');
  game.role('sender', 'SENDER');
  game.role('spy', 'DECODER');
  game.role('other', 'DECODER');
  game.control('start');
  const lease = view('sender').player!.sender!.lease;
  function send(index: number) {
    game.send('sender', lease, index, alpha.mission[index]);
    return view('spy', alpha.frequency).player!.transmissions[0].id;
  }
  return {game, view, admin, alpha, bravo, charlie, lease, send, advance: (ms: number) => {time += ms;}};
}

test('Morse handles boundaries, blanks, bad letters and both correction types', () => {
  const input = (commands: Command[]) => commands.reduce(enter, emptyInput);
  assert.equal(input(['CONFIRM']).word, '');
  const sos: Command[] = ['DOT', 'DOT', 'DOT', 'CONFIRM', 'DASH', 'DASH', 'DASH', 'CONFIRM', 'DOT', 'DOT', 'DOT', 'CONFIRM'];
  assert.equal(input(sos).word, 'SOS');
  assert.equal(input([...sos, 'DOT', 'DELETE']).event, 'DELETE_SYMBOL');
  assert.equal(input([...sos, 'DELETE']).word, 'SO');
  assert.equal(input([...sos, 'DELETE']).event, 'DELETE_LETTER');
  const invalid = input([...sos, 'DOT', 'DOT', 'DOT', 'DOT', 'DOT', 'CONFIRM']);
  assert.equal(invalid.word, 'SOS');
  assert.ok(invalid.error);
});

test('serial parser handles partial lines, CRLF, batches and unknown input', () => {
  const parser = new SerialLines();
  const seen: Command[] = [];
  for (const chunk of ['DO', 'T\r\nDASH\nINVALID\nCON', 'FIRM\n', 'x'.repeat(76), 'DOT\nDELETE\n'])
    parser.accept(chunk, command => seen.push(command));
  assert.deepEqual(seen, ['DOT', 'DASH', 'CONFIRM', 'DELETE']);
});

test('serial input treats interleaved held buttons independently and accepts them again after release', () => {
  const parser = new SerialLines();
  const seen: Command[] = [];
  const record = (command: Command) => seen.push(command);
  parser.accept('DOT\nDOT\n', record, 0);
  parser.accept('DOT\nDASH\n', record, 25);
  parser.accept('DOT\nDASH\nCONFIRM\n', record, 55);
  parser.accept('DASH\nCONFIRM\n', record, 85);
  parser.accept('DOT\nDASH\n', record, 130);
  assert.deepEqual(seen, ['DOT', 'DASH', 'CONFIRM', 'DOT']);
});

test('button snapshots distinguish a hold from a new press even in the same read', () => {
  const parser = new SerialLines();
  const seen: string[] = [];
  const record = (command: Command, action: string) => seen.push(`${command} ${action}`);
  parser.accept('BUT', record, 0);
  parser.accept('TONS DOT\r\nBUTTONS DOT DASH\nBUTTONS DOT INVALID\nBUTTONS DOT\n', record, 0);
  parser.accept('BUTTONS\nBUTTONS DOT\nBUTTONS\nBUTTONS CONFIRM\n', record, 0);
  assert.deepEqual(seen, [
    'DOT press', 'DASH press', 'DASH release', 'DOT release', 'DOT press', 'DOT release', 'CONFIRM press',
  ]);
});

test('ciphers are reversible and every configured mission length works', () => {
  for (const [cipher, expected] of [['Atbash', 'SVOOL'], ['Reverse Word', 'OLLEH']] as const) {
    assert.equal(cipherWord('hello', cipher), expected);
    assert.equal(cipherWord(expected, cipher), 'HELLO');
  }
  for (let size = 2; size <= 30; size++) {
    const missions = makeMissions(6, size);
    assert.equal(new Set(missions.map(words => words.join(' '))).size, 6);
    assert.ok(missions.every(words => words.length === size && words.every(word => /^[A-Z]+$/.test(word))));
  }
  assert.equal(configSchema.safeParse({...defaultConfig, minChannel: 7, maxChannel: 8}).success, false);
  assert.equal(configSchema.safeParse({...defaultConfig, words: 4}).success, false);
});

test('only the authorized sender can advance a word and a position scores once', () => {
  const {game, send, lease, alpha, view} = fixture();
  assert.throws(() => game.role('backup', 'SENDER'), /occupied/);
  assert.throws(() => game.open(defaultConfig), /frozen/);
  assert.throws(() => game.send('sender', lease, 0, 'WRONG'), /does not match/);
  assert.throws(() => game.send('backup', lease, 0, alpha.mission[0]), /reservation/);
  send(0);
  assert.throws(() => send(0), /no longer current/);
  assert.equal(view('sender').player!.team.score, 10);
  assert.equal(view('spy').player!.sender, undefined);
  assert.equal(view('backup').player!.sender, undefined);
});

test('compromise requires distinct positions intercepted by one team and scores once', () => {
  const {game, send, alpha, view} = fixture();
  const first = send(0);
  assert.deepEqual(game.claim('spy', alpha.frequency, first, alpha.mission[0], alpha.id), {outcome: 'correct', points: 15});
  assert.throws(() => game.claim('spy', alpha.frequency, first, alpha.mission[0], alpha.id), /already/);
  const second = send(1);
  assert.deepEqual(game.claim('other', alpha.frequency, second, alpha.mission[1], alpha.id), {outcome: 'correct', points: 15});
  assert.equal(view('sender').player!.team.compromised, false);
  assert.deepEqual(game.claim('spy', alpha.frequency, second, alpha.mission[1], alpha.id), {outcome: 'correct', points: 55});
  assert.equal(view('sender').player!.team.score, -20);
  assert.equal(view('spy').player!.team.score, 70);
  const third = send(2);
  assert.deepEqual(game.claim('other', alpha.frequency, third, 'WRONG', alpha.id), {outcome: 'wrong-word', points: 0});
  assert.throws(() => game.claim('other', alpha.frequency, third, alpha.mission[2], alpha.id), /already/);
  send(3);
  assert.equal(view('sender').player!.team.score, 50);
  assert.equal(view('sender').player!.team.secured, false);
});

test('the wrong sender guess scores zero and uses only the guessing team’s attempt', () => {
  const {game, send, alpha, bravo, charlie, view} = fixture();
  const id = send(0);
  const packet = view('spy', alpha.frequency).player!.transmissions[0];
  assert.equal('callSign' in packet || 'teamId' in packet, false);
  assert.throws(() => game.claim('spy', alpha.frequency, id, alpha.mission[0], bravo.id), /enemy team/);
  assert.deepEqual(game.claim('spy', alpha.frequency, id, alpha.mission[0], charlie.id), {outcome: 'wrong-team', points: 0});
  assert.equal(view('spy').player!.team.score, 0);
  assert.equal(view('spy', alpha.frequency).player!.transmissions[0].attempted, true);
  assert.throws(() => game.claim('spy', alpha.frequency, id, alpha.mission[0], alpha.id), /already/);
  assert.deepEqual(game.claim('other', alpha.frequency, id, alpha.mission[0], alpha.id), {outcome: 'correct', points: 15});
});

test('completion commits before a later claim and awards a secured bonus', () => {
  const {game, send, alpha, view} = fixture();
  const first = send(0);
  send(1); send(2); send(3);
  assert.throws(() => game.claim('spy', alpha.frequency, first, alpha.mission[0], alpha.id), /closed/);
  assert.equal(view('sender').player!.team.secured, true);
  assert.equal(view('sender').player!.team.score, 120);
});

test('ciphertext hides before submission closes, and pause freezes both deadlines', () => {
  const {game, send, alpha, view, advance} = fixture();
  const transmission = send(0);
  assert.equal(defaultConfig.visibility, 10);
  assert.equal(defaultConfig.submissionWindow, 40);
  advance(1200);
  game.control('pause');
  const remaining = view().remaining;
  advance(9000);
  assert.equal(view().remaining, remaining);
  const paused = view('spy', alpha.frequency).player!.transmissions[0];
  assert.equal(paused.visibilityRemaining, 1800);
  assert.equal(paused.submissionRemaining, 38800);
  assert.throws(() => game.claim('spy', alpha.frequency, transmission, alpha.mission[0], alpha.id), /unavailable/);
  game.control('resume');
  advance(1800);
  const hidden = view('spy', alpha.frequency).player!.transmissions[0];
  assert.equal(hidden.id, transmission);
  assert.equal('ciphertext' in hidden, false);
  assert.equal(hidden.submissionRemaining, 37000);
  assert.equal(hidden.eligible, true);
  assert.equal(view('other', alpha.frequency).player!.transmissions.length, 0);
  assert.throws(() => game.claim('other', alpha.frequency, transmission, alpha.mission[0], alpha.id), /missed/);
  assert.deepEqual(game.claim('spy', alpha.frequency, transmission, alpha.mission[0], alpha.id), {outcome: 'correct', points: 15});
  advance(37000);
  assert.equal(view('spy', alpha.frequency).player!.transmissions.length, 0);
  assert.throws(() => game.claim('spy', alpha.frequency, transmission, alpha.mission[0], alpha.id), /no longer available/);
  advance(remaining);
  assert.equal(view().state, 'FINISHED');
});

test('a shorter submission window can close while the ciphertext is still visible', () => {
  const {game, view, send, advance, alpha} = fixture({visibility: 10, submissionWindow: 3});
  const id = send(0);
  advance(3000);
  const viewAfterDeadline = view('spy', alpha.frequency).player!.transmissions[0];
  assert.equal(viewAfterDeadline.id, id);
  assert.ok(viewAfterDeadline.ciphertext);
  assert.equal(viewAfterDeadline.eligible, false);
  assert.throws(() => game.claim('spy', alpha.frequency, id, alpha.mission[0], alpha.id), /deadline/);
});

test('sender heartbeat, lease expiry, handover and release block stale sends', () => {
  const {game, send, alpha, view, advance, lease} = fixture();
  send(0);
  advance(10_000);
  game.heartbeat('sender', lease);
  advance(6000);
  assert.throws(() => game.role('backup', 'SENDER'), /occupied/);
  advance(9000);
  game.role('backup', 'SENDER');
  assert.throws(() => game.send('sender', lease, 1, alpha.mission[1]), /no longer valid/);
  const backup = view('backup').player!;
  assert.equal(backup.team.index, 1);
  game.role('backup', 'NONE');
  game.role('backup', 'SENDER');
  assert.throws(() => game.send('backup', backup.sender!.lease, 1, alpha.mission[1]), /no longer valid/);
  game.send('backup', view('backup').player!.sender!.lease, 1, alpha.mission[1]);
  assert.equal(view('backup').player!.team.index, 2);
});
