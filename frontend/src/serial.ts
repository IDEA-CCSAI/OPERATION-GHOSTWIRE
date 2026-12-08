import {useEffect, useRef, useState} from 'react';
import {commands, type Command} from '../../shared/morse.ts';

const legacyRepeatGapMs = 65;
const isCommand = (value: string): value is Command => commands.some(command => command === value);
type SerialAction = 'press' | 'release' | 'tap';
type ReceiveCommand = (command: Command, action: SerialAction) => void;

export class SerialLines {
  private line = '';
  private discard = false;
  private lastSeen = new Map<Command, number>();
  private held = new Set<Command>();

  accept(chunk: string, receive: ReceiveCommand, receivedAt = performance.now()) {
    for (const character of chunk) {
      if (character === '\n') {
        if (!this.discard) this.receiveLine(this.line.trim(), receive, receivedAt);
        this.line = '';
        this.discard = false;
      } else if (!this.discard) {
        this.line += character;
        if (this.line.length > 64) { this.line = ''; this.discard = true; }
      }
    }
  }

  private receiveLine(line: string, receive: ReceiveCommand, receivedAt: number) {
    const [prefix, ...labels] = line.split(/\s+/);
    if (prefix === 'BUTTONS' && labels.every(isCommand)) {
      const previouslyHeld = this.held;
      this.held = new Set(labels);
      for (const button of previouslyHeld) {
        if (!this.held.has(button)) receive(button, 'release');
      }
      for (const button of this.held) {
        if (!previouslyHeld.has(button)) receive(button, 'press');
      }
    } else if (isCommand(line)) {
      // Older sketches send standalone commands without release information.
      const previous = this.lastSeen.get(line);
      this.lastSeen.set(line, receivedAt);
      if (previous === undefined || receivedAt - previous >= legacyRepeatGapMs) receive(line, 'tap');
    }
  }
}

export function useSerial(onCommand: ReceiveCommand, unlockAudio: () => void, onDisconnect: () => void) {
  const receive = useRef(onCommand);
  receive.current = onCommand;
  const stop = useRef(onDisconnect);
  stop.current = onDisconnect;
  const device = useRef<SerialPort | null>(null);
  const reader = useRef<ReadableStreamDefaultReader<Uint8Array> | null>(null);
  const mounted = useRef(true);
  const closing = useRef(false);
  const [state, setState] = useState<'idle' | 'opening' | 'connected' | 'closing'>('idle');
  const [error, setError] = useState('');
  const [last, setLast] = useState<Command>();
  const supported = window.isSecureContext && 'serial' in navigator;

  async function disconnect() {
    if (!reader.current) return;
    closing.current = true;
    stop.current();
    setState('closing');
    await reader.current.cancel().catch(() => {});
  }

  async function connect() {
    if (!supported || state !== 'idle') return;
    unlockAudio();
    closing.current = false;
    setState('opening');
    setError('');
    setLast(undefined);
    let port: SerialPort | null = null;
    let opened = false;
    try {
      port = await navigator.serial.requestPort();
      if (!mounted.current) return;
      await port.open({baudRate: 115200});
      opened = true;
      if (!mounted.current) return;
      const stream = port.readable;
      if (!stream) throw new Error('Serial port is unavailable.');
      device.current = port;
      const input = stream.getReader();
      reader.current = input;
      setState('connected');
      const decoder = new TextDecoder();
      const lines = new SerialLines();
      try {
        while (!closing.current) {
          const {value, done} = await input.read();
          if (done) break;
          lines.accept(decoder.decode(value, {stream: true}), (command, action) => {
            if (!mounted.current || closing.current) return;
            if (action !== 'release') setLast(command);
            receive.current(command, action);
          });
        }
        if (!closing.current && mounted.current) setError('ESP32 disconnected. Reconnect or use the keyboard.');
      } finally {
        input.releaseLock();
      }
    } catch (cause) {
      if (!closing.current && mounted.current && !(cause instanceof DOMException && cause.name === 'NotFoundError')) {
        setError(opened ? 'ESP32 disconnected. Reconnect or use the keyboard.' :
          'Could not open the port. Check the cable and close Arduino Serial Monitor.');
      }
    } finally {
      stop.current();
      reader.current = null;
      device.current = null;
      if (opened && port) await port.close().catch(() => {});
      if (mounted.current) setState('idle');
    }
  }

  useEffect(() => {
    mounted.current = true;
    const lost = (event: Event) => {
      if (event.target !== device.current) return;
      setError('ESP32 disconnected. Reconnect or use the keyboard.');
      closing.current = true;
      stop.current();
      setState('closing');
      void reader.current?.cancel().catch(() => {});
    };
    if (supported) navigator.serial.addEventListener('disconnect', lost);
    return () => {
      mounted.current = false;
      closing.current = true;
      if (supported) navigator.serial.removeEventListener('disconnect', lost);
      void reader.current?.cancel().catch(() => {});
    };
  }, [supported]);

  return {connect, disconnect, error, last, state, supported};
}
