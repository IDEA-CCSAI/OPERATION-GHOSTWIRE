import assert from 'node:assert/strict';
import {once} from 'node:events';
import test from 'node:test';
import {io, type Socket} from 'socket.io-client';
import {createOperation} from '../backend/server.ts';
import {cipherWord, type RadioEvent} from '../shared/morse.ts';
import {defaultConfig, type ClientEvents, type Reply, type ServerEvents, type Snapshot} from '../shared/protocol.ts';

test('HTTP sessions and multiplayer actions reconcile across real sockets', {timeout: 12_000}, async () => {
  const operation = createOperation({password: 'test-game-master-password'});
  const sockets: Socket<ServerEvents, ClientEvents>[] = [];
  operation.server.listen(0, '127.0.0.1');
  await once(operation.server, 'listening');
  const address = operation.server.address();
  assert.ok(address && typeof address !== 'string');
  const base = 'http://127.0.0.1:' + address.port;
  async function http<T>(path: string, body?: unknown, cookie = '') {
    const response = await fetch(base + '/api/' + path, {
      method: path === 'state' ? 'GET' : 'POST', headers: {'Content-Type': 'application/json', Cookie: cookie},
      body: JSON.stringify(body),
    });
    return {status: response.status, cookie: response.headers.get('set-cookie') ?? '', result: await response.json() as Reply<T>};
  }
  const state = async (cookie = '') => value((await http<Snapshot>('state', undefined, cookie)).result);
  const connect = async (cookie: string) => {
    const socket: Socket<ServerEvents, ClientEvents> = io(base, {
      extraHeaders: {Cookie: cookie}, autoConnect: false, forceNew: true, transports: ['websocket'],
    });
    sockets.push(socket);
    let snapshot!: Snapshot;
    socket.on('snapshot', data => {snapshot = data;});
    const first = new Promise<Snapshot>(resolve => socket.once('snapshot', resolve));
    socket.connect();
    await first;
    return {socket, get snapshot() { return snapshot; }};
  };
  try {
    assert.equal((await http('admin/open', defaultConfig)).status, 401);
    const admin = await http('admin/login', 'test-game-master-password');
    assert.match(admin.cookie, /HttpOnly/);
    const root = admin.cookie.split(';')[0];
    const config = {...defaultConfig, words: 3, threshold: 1, cipher: 'Atbash' as const, maxChannel: 5};
    assert.equal((await http('admin/open', config, root)).status, 200);
    const [alpha, bravo, charlie] = (await state(root)).admin!.teams;
    const join = async (code: string) => (await http('join', code)).cookie.split(';')[0];
    assert.equal((await http('join', 'abc')).status, 400);
    const sameTeam = await Promise.all([join(alpha.code), join(alpha.code)]);
    const spyCookie = await join(bravo.code);
    const [a, b, spy] = await Promise.all([...sameTeam, spyCookie].map(connect));
    assert.equal(a.snapshot.state, 'LOBBY');
    const playerSockets = [a, b];
    const roles = await Promise.all(playerSockets.map(client => client.socket.emitWithAck('player:role', 'SENDER')));
    assert.equal(roles.filter(reply => reply.ok).length, 1);
    const operator = playerSockets[roles[0].ok ? 0 : 1];
    const operatorCookie = sameTeam[roles[0].ok ? 0 : 1];
    value(await spy.socket.emitWithAck('player:role', 'DECODER'));
    const observers = await Promise.all(Array.from({length: 17}, async () => connect(await join(charlie.code))));
    assert.equal((await state(root)).admin!.connected, 20);
    assert.equal((await http('admin/control', 'start', root)).status, 200);
    const initial = (await state(operatorCookie)).player!.sender!;
    const occupied = [alpha.frequency, bravo.frequency, charlie.frequency];
    const empty = [1, 2, 3, 4, 5].find(channel => !occupied.includes(channel))!;
    for (const observer of observers) observer.socket.on('radio:morse', () => assert.fail('Signal leaked to an untuned socket'));
    await Promise.all(observers.map(observer => observer.socket.emitWithAck('player:role', 'DECODER').then(value)));
    await Promise.all(observers.map(observer => observer.socket.emitWithAck('decoder:tune', empty).then(value)));
    value(await spy.socket.emitWithAck('decoder:tune', empty));
    assert.equal(spy.snapshot.player!.transmissions.length, 0);
    value(await spy.socket.emitWithAck('decoder:tune', alpha.frequency));
    const radio = new Promise<[number, RadioEvent][]>(resolve => {
      const events: [number, RadioEvent][] = [];
      const receive = (channel: number, event: RadioEvent) => {
        events.push([channel, event]);
        if (events.length === 2) {
          spy.socket.off('radio:morse', receive);
          resolve(events);
        }
      };
      spy.socket.on('radio:morse', receive);
    });
    operator.socket.emit('sender:morse', {event: 'DOT', index: 0, lease: initial.lease});
    operator.socket.emit('sender:morse', {event: 'DASH', index: 0, lease: initial.lease});
    assert.deepEqual(await radio, [[alpha.frequency, 'DOT'], [alpha.frequency, 'DASH']]);
    const packet = {index: 0, word: alpha.mission[0], lease: initial.lease};
    const capture = new Promise<Snapshot>(resolve => {
      const received = (snapshot: Snapshot) => {
        if (!snapshot.player?.transmissions.length) return;
        spy.socket.off('snapshot', received);
        resolve(snapshot);
      };
      spy.socket.on('snapshot', received);
    });
    const reports = await Promise.all([
      operator.socket.emitWithAck('sender:send', packet), operator.socket.emitWithAck('sender:send', packet),
    ]);
    assert.equal(reports.filter(reply => reply.ok).length, 1);
    const transmission = (await capture).player!.transmissions[0];
    assert.equal(transmission.ciphertext, cipherWord(packet.word, 'Atbash'));
    assert.equal(spy.snapshot.player!.sender, undefined);
    assert.equal(spy.snapshot.admin, undefined);
    assert.equal('callSign' in transmission || 'teamId' in transmission, false);
    const outcome = value(await spy.socket.emitWithAck('decoder:intelligence', {
      id: transmission.id, answer: packet.word, suspectedTeamId: alpha.id,
    }));
    assert.deepEqual(outcome, {outcome: 'correct', points: 55});
    assert.equal(spy.snapshot.board.find(team => team.id === alpha.id)?.compromised, true);
    operator.socket.disconnect();
    const restored = await connect(operatorCookie);
    assert.equal(restored.snapshot.player!.team.index, 1);
    assert.equal(restored.snapshot.player!.sender!.lease, initial.lease);
    for (const index of [1, 2])
      value(await restored.socket.emitWithAck('sender:send', {index, word: alpha.mission[index], lease: initial.lease}));
    assert.equal((await state()).board.find(team => team.id === alpha.id)?.completed, true);
    assert.equal((await http('leave', undefined, spyCookie)).status, 200);
    assert.equal((await state(spyCookie)).player, undefined);
    assert.equal((await spy.socket.emitWithAck('player:role', 'DECODER')).ok, false);
    await http('admin/control', 'end', root);
    assert.equal((await state()).results?.length, 3);
    const reset = new Promise<void>(resolve => spy.socket.on('snapshot', snapshot => {
      if (snapshot.state === 'CONFIGURING') {
        assert.equal(snapshot.player, undefined);
        resolve();
      }
    }));
    await http('admin/control', 'reset', root);
    await reset;
    assert.equal((await state(operatorCookie)).player, undefined);
    assert.equal((await http('join', alpha.code)).status, 409);
  } finally {
    sockets.forEach(socket => socket.disconnect());
    await operation.close();
  }
});

function value<T>(reply: Reply<T>): T {
  if (!reply.ok) throw new Error(reply.error);
  return reply.value;
}
