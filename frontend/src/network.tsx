import {createContext, useContext, useEffect, useMemo, useState, type ReactNode} from 'react';
import {io, type Socket} from 'socket.io-client';
import type {ClientEvents, Reply, ServerEvents, Snapshot} from '../../shared/protocol.ts';

export const socket: Socket<ServerEvents, ClientEvents> = io({autoConnect: false});
export const errorText = (error: unknown) => error instanceof Error ? error.message : 'Something went wrong. Try again.';
export function unpack<T>(reply: Reply<T>): T {
  if (!reply.ok) throw new Error(reply.error);
  return reply.value;
}

export async function post(path: string, value?: unknown) {
  const response = await fetch('/api/' + path, {
    method: 'POST',
    headers: {'Content-Type': 'application/json'},
    body: JSON.stringify(value),
  });
  return unpack(await response.json() as Reply<unknown>);
}

export function refreshSession() {
  socket.disconnect().connect();
}

type LiveState = {snapshot?: Snapshot; connected: boolean; reconnects: number};
const Live = createContext<LiveState>({connected: false, reconnects: 0});
export function LiveProvider({children}: {children: ReactNode}) {
  const [snapshot, setSnapshot] = useState<Snapshot>();
  const [connected, setConnected] = useState(false);
  const [reconnects, setReconnects] = useState(0);
  useEffect(() => {
    const connect = () => { setReconnects(count => count + 1); };
    const receive = (value: Snapshot) => { setSnapshot(value); setConnected(true); };
    const disconnect = () => setConnected(false);
    socket.on('connect', connect).on('disconnect', disconnect).on('snapshot', receive).connect();
    return () => {
      socket.off('connect', connect).off('disconnect', disconnect).off('snapshot', receive).disconnect();
    };
  }, []);
  const lease = snapshot?.player?.lease;
  useEffect(() => {
    if (!lease || !connected) return;
    socket.emit('player:heartbeat', lease);
    const interval = window.setInterval(() => {
      if (socket.connected) socket.emit('player:heartbeat', lease);
    }, 5000);
    return () => window.clearInterval(interval);
  }, [lease, connected]);
  const state = useMemo(() => ({snapshot, connected, reconnects}), [snapshot, connected, reconnects]);
  return <Live.Provider value={state}>{children}</Live.Provider>;
}
export const useLive = () => useContext(Live);
