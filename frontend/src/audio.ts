import {useCallback, useEffect, useRef, useState} from 'react';
import type {RadioEvent} from '../../shared/morse.ts';

const tones: Record<RadioEvent, [number, number][]> = {
  DOT: [[680, 0.07]], DASH: [[680, 0.21]], LETTER_BOUNDARY: [[410, 0.055]],
  DELETE_SYMBOL: [[330, 0.075]], DELETE_LETTER: [[480, 0.07], [220, 0.10]],
};

export function useRadioAudio(autoEnable: boolean) {
  const context = useRef<AudioContext | null>(null);
  const scheduled = useRef(0);
  const [enabled, setEnabled] = useState(autoEnable);
  const [volume, setVolume] = useState(0.45);
  const unlock = useCallback(() => {
    try {
      context.current ??= new AudioContext();
      if (context.current.state === 'suspended') void context.current.resume().catch(() => {});
    } catch { /* The visual controls remain available without audio. */ }
  }, []);
  const play = useCallback((event: RadioEvent) => {
    const audio = context.current;
    if (!enabled || !volume || !audio || audio.state === 'closed') return;
    if (scheduled.current > audio.currentTime + 1.5) return;
    tones[event].forEach(([frequency, duration]) => {
      const start = Math.max(audio.currentTime + 0.005, scheduled.current);
      const end = start + duration;
      const oscillator = audio.createOscillator();
      const gain = audio.createGain();
      oscillator.frequency.value = frequency;
      gain.gain.setValueAtTime(0, start);
      gain.gain.linearRampToValueAtTime(volume * 0.24, start + 0.006);
      gain.gain.setValueAtTime(volume * 0.24, end - 0.012);
      gain.gain.linearRampToValueAtTime(0, end);
      oscillator.connect(gain).connect(audio.destination);
      oscillator.start(start);
      oscillator.stop(end);
      scheduled.current = end + 0.016;
    });
  }, [enabled, volume]);
  useEffect(() => () => { if (context.current) void context.current.close().catch(() => {}); }, []);
  return {enabled, volume, setVolume, play, unlock, toggle: () => { unlock(); setEnabled(value => !value); }};
}
export type RadioAudio = ReturnType<typeof useRadioAudio>;
