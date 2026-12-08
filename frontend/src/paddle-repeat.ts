import {useCallback, useEffect, useRef} from 'react';
import type {Command} from '../../shared/morse.ts';

type Paddle = 'DOT' | 'DASH';
type Input = 'keyboard' | 'usb';
type Source = `${Input}:${string}`;
type Hold = {sources: Set<Source>; timer: number};

export function usePaddleRepeat(onPress: (command: Command) => void, speed: number, disabled?: boolean) {
  const handler = useRef(onPress);
  handler.current = onPress;
  const paddles = useRef(new Map<Paddle, Hold>());

  const clear = useCallback((input?: Input) => {
    for (const [paddle, hold] of paddles.current) {
      for (const source of hold.sources) {
        if (!input || source.startsWith(input + ':')) hold.sources.delete(source);
      }
      if (hold.sources.size === 0) {
        window.clearInterval(hold.timer);
        paddles.current.delete(paddle);
      }
    }
  }, []);

  const release = useCallback((source: Source) => {
    for (const [paddle, hold] of paddles.current) {
      if (hold.sources.delete(source) && hold.sources.size === 0) {
        window.clearInterval(hold.timer);
        paddles.current.delete(paddle);
      }
    }
  }, []);

  const startTimer = useCallback((paddle: Paddle) =>
    window.setInterval(() => handler.current(paddle), 1000 / speed), [speed]);

  const press = useCallback((command: Command, source?: Source) => {
    if (disabled) return;
    if (!source || (command !== 'DOT' && command !== 'DASH')) {
      handler.current(command);
      return;
    }
    const hold = paddles.current.get(command);
    if (hold?.sources.has(source)) return;
    handler.current(command);
    if (hold) hold.sources.add(source);
    else paddles.current.set(command, {sources: new Set([source]), timer: startTimer(command)});
  }, [disabled, startTimer]);

  useEffect(() => {
    if (disabled) {
      clear();
      return;
    }
    for (const [paddle, hold] of paddles.current) {
      window.clearInterval(hold.timer);
      hold.timer = startTimer(paddle);
    }
  }, [clear, disabled, startTimer]);

  useEffect(() => () => clear(), [clear]);
  return {press, release, clear};
}
