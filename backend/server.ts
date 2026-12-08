import {createHash, randomBytes, timingSafeEqual} from 'node:crypto';
import {createServer} from 'node:http';
import {resolve} from 'node:path';
import {fileURLToPath} from 'node:url';
import express, {type Request, type Response} from 'express';
import {Server} from 'socket.io';
import {z} from 'zod';
import {actionSchemas, configSchema, type ClientEvents, type Reply, type ServerEvents} from '../shared/protocol.ts';
import {Game, GameError, playerSessionMs} from './game.ts';

const sessionMs = 12 * 60 * 60_000;
const token = () => randomBytes(32).toString('hex');
const hash = (value: string) => createHash('sha256').update(value).digest();
const cookie = (header: string | undefined, name: string) =>
  header?.split(';').map(item => item.trim()).find(item => item.startsWith(name + '='))?.slice(name.length + 1) ?? '';

class RequestError extends GameError {
  constructor(message: string, readonly status: number) { super(message); }
}
function failure(error: unknown) {
  if (error instanceof z.ZodError) return {status: 400, error: error.issues.map(issue => issue.message).join(' ')};
  if (error instanceof RequestError) return {status: error.status, error: error.message};
  if (error instanceof GameError) return {status: 409, error: error.message};
  console.error(error);
  return {status: 500, error: 'Headquarters could not process that request.'};
}

export function createOperation(options: {
  password: string; secure?: boolean; origin?: string; game?: Game; staticDir?: string;
}) {
  const game = options.game ?? new Game();
  const app = express();
  const server = createServer(app);
  const adminSessions = new Map<string, number>();
  const attempts = new Map<string, {ends: number; count: number}>();
  const commonCookie = {path: '/', httpOnly: true, secure: !!options.secure, sameSite: 'strict' as const};
  const originAllowed = (origin: string | undefined, host: string | undefined) => {
    if (!origin) return true;
    if (options.origin) return origin === options.origin;
    return !options.secure && origin === 'http://' + host;
  };
  type SocketData = {
    player: string;
    admin: string;
    channel: number | null;
    radioWindow?: {start: number; count: number};
  };
  const io = new Server<ClientEvents, ServerEvents, Record<string, never>, SocketData>(server, {
    serveClient: false, maxHttpBufferSize: 8_192,
    allowRequest: (request, allow) => allow(null, originAllowed(request.headers.origin, request.headers.host)),
  });
  const activeAdmin = (id: string) => (adminSessions.get(id) ?? 0) > Date.now();
  const sockets = () => [...io.sockets.sockets.values()];
  const online = () => new Set(sockets().map(socket => socket.data.player).filter(Boolean));
  function broadcast() {
    const connected = online();
    for (const socket of sockets()) {
      const {player, admin, channel} = socket.data;
      const view = game.snapshot(player, activeAdmin(admin), channel, connected);
      if (view.player?.role !== 'DECODER') socket.data.channel = null;
      socket.emit('snapshot', view);
    }
  }
  function limit(key: string, maximum: number) {
    let entry = attempts.get(key);
    if (!entry || Date.now() >= entry.ends) {
      entry = {ends: Date.now() + 60_000, count: 0};
      attempts.set(key, entry);
    }
    if (entry.count >= maximum) throw new RequestError('Too many attempts. Try again in one minute.', 429);
    entry.count++;
  }

  app.disable('x-powered-by');
  app.use('/api', (req, res, next) => {
    res.set('Cache-Control', 'no-store');
    if (req.method !== 'GET' && !originAllowed(req.headers.origin, req.headers.host)) {
      res.status(403).json({ok: false, error: 'Request origin is not allowed.'});
      return;
    }
    next();
  }, express.json({limit: '12kb', strict: false}));

  const requireAdmin = (req: Request) => {
    if (!activeAdmin(cookie(req.headers.cookie, 'gw_admin'))) throw new RequestError('Sign in as game master.', 401);
  };
  function post(path: string, action: (req: Request, res: Response) => unknown) {
    app.post('/api/' + path, (req, res) => {
      try {
        const value = action(req, res);
        res.json({ok: true, value});
        broadcast();
      } catch (error) {
        const reply = failure(error);
        res.status(reply.status).json({ok: false, error: reply.error});
      }
    });
  }
  app.get('/api/state', (req, res) => res.json({
    ok: true, value: game.snapshot(cookie(req.headers.cookie, 'gw_player'), activeAdmin(cookie(req.headers.cookie, 'gw_admin')), null, online()),
  }));
  post('admin/login', (req, res) => {
    const password = actionSchemas.login.parse(req.body);
    const ip = 'admin:' + req.ip;
    if ((attempts.get(ip)?.ends ?? 0) > Date.now() && (attempts.get(ip)?.count ?? 0) >= 10)
      throw new RequestError('Too many attempts. Try again in one minute.', 429);
    if (!timingSafeEqual(hash(password), hash(options.password))) {
      limit(ip, 10);
      throw new RequestError('Incorrect game master password.', 401);
    }
    attempts.delete(ip);
    adminSessions.delete(cookie(req.headers.cookie, 'gw_admin'));
    const id = token();
    adminSessions.set(id, Date.now() + sessionMs);
    res.cookie('gw_admin', id, {...commonCookie, maxAge: sessionMs, encode: String});
  });
  post('admin/logout', (req, res) => {
    adminSessions.delete(cookie(req.headers.cookie, 'gw_admin'));
    res.clearCookie('gw_admin', commonCookie);
  });
  post('admin/validate', req => {
    requireAdmin(req);
    configSchema.parse(req.body);
  });
  post('admin/open', req => { requireAdmin(req); game.open(req.body); });
  post('admin/control', req => { requireAdmin(req); game.control(actionSchemas.admin.parse(req.body)); });
  post('admin/remove', req => { requireAdmin(req); game.remove(actionSchemas.remove.parse(req.body)); });
  post('join', (req, res) => {
    const code = actionSchemas.join.parse(req.body);
    const ip = 'join:' + req.ip;
    const entry = attempts.get(ip);
    if (entry && entry.ends > Date.now() && entry.count >= 25)
      throw new RequestError('Too many attempts. Try again in one minute.', 429);
    let playerToken: string;
    try {
      playerToken = game.join(code, token(), cookie(req.headers.cookie, 'gw_player'));
    } catch (error) {
      limit(ip, 25);
      throw error;
    }
    res.cookie('gw_player', playerToken, {...commonCookie, maxAge: playerSessionMs, encode: String});
  });
  post('leave', (req, res) => {
    game.leave(cookie(req.headers.cookie, 'gw_player'));
    res.clearCookie('gw_player', commonCookie);
  });
  app.use('/api', (_req, res) => res.status(404).json({ok: false, error: 'Unknown request.'}));
  const dist = options.staticDir ? resolve(options.staticDir) : fileURLToPath(new URL('../dist', import.meta.url));
  app.use(express.static(dist));
  app.get('/{*path}', (_req, res, next) => {
    res.sendFile('index.html', {root: dist}, error => { if (error) next(error); });
  });
  app.use((error: {status?: number}, _req: Request, res: Response, _next: unknown) => {
    const status = error.status ?? 500;
    res.status(status).json({ok: false, error: status === 404 ? 'Page unavailable. Build the frontend first.' : 'Invalid or unavailable request.'});
  });

  io.on('connection', socket => {
    socket.data.player = cookie(socket.request.headers.cookie, 'gw_player');
    socket.data.admin = cookie(socket.request.headers.cookie, 'gw_admin');
    socket.data.channel = null;
    const id = socket.data.player;
    function ack<T>(respond: (reply: Reply<T>) => void, action: () => T) {
      if (typeof respond !== 'function') return;
      try {
        const value = action();
        broadcast();
        respond({ok: true, value});
      } catch (error) {
        respond({ok: false, error: failure(error).error});
      }
    }
    broadcast();
    socket.on('disconnect', broadcast);
    socket.on('player:role', (role, respond) => ack(respond, () => {
      game.role(id, actionSchemas.role.parse(role));
      socket.data.channel = null;
    }));
    socket.on('player:heartbeat', key => {
      try { game.heartbeat(id, actionSchemas.heartbeat.parse(key)); } catch { /* Expiry is reflected in the next snapshot. */ }
    });
    socket.on('sender:morse', input => {
      try {
        const {event, lease, index} = actionSchemas.morse.parse(input);
        const channel = game.radio(id, lease, index);
        if (channel === null) return;
        const time = performance.now();
        // A USB scan can report multiple new presses at the same time.
        if (!socket.data.radioWindow || time - socket.data.radioWindow.start >= 80) {
          socket.data.radioWindow = {start: time, count: 0};
        }
        if (socket.data.radioWindow.count >= 8) return;
        socket.data.radioWindow.count++;
        for (const listener of sockets()) {
          if (listener.data.channel !== channel) continue;
          try {
            game.canTune(listener.data.player, channel);
            listener.emit('radio:morse', channel, event);
          } catch { /* Role or session changed after tuning. */ }
        }
      } catch { /* Stale or unauthorized key events have no effect. */ }
    });
    socket.on('sender:send', (input, respond) => ack(respond, () => {
      const {index, word, lease} = actionSchemas.send.parse(input);
      game.send(id, lease, index, word);
    }));
    socket.on('decoder:tune', (input, respond) => ack(respond, () => {
      const channel = actionSchemas.tune.parse(input);
      game.canTune(id, channel);
      socket.data.channel = channel;
    }));
    socket.on('decoder:intelligence', (input, respond) => ack(respond, () => {
      const {id: transmission, answer, suspectedTeamId} = actionSchemas.intelligence.parse(input);
      return game.claim(id, socket.data.channel, transmission, answer, suspectedTeamId);
    }));
  });
  const timer = setInterval(() => {
    game.tick();
    for (const [key, entry] of attempts) if (entry.ends <= Date.now()) attempts.delete(key);
    for (const [key, expiration] of adminSessions) if (expiration <= Date.now()) adminSessions.delete(key);
    broadcast();
  }, 500);
  timer.unref();
  return {server, io, game, close: async () => { clearInterval(timer); await io.close(); }};
}
