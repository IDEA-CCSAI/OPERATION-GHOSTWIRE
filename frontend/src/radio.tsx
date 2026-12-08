import {useEffect, useRef, useState, type ReactNode} from 'react';
import {alphabet, commands, emptyInput, enter, morseChart, type Command, type Input, type RadioEvent} from '../../shared/morse.ts';
import {type RadioAudio, useRadioAudio} from './audio';
import {usePaddleRepeat} from './paddle-repeat';
import {useSerial} from './serial';

const keys: Partial<Record<string, Command>> = {
  ArrowRight: 'DOT', ArrowLeft: 'DASH', '.': 'DOT', '-': 'DASH', Backspace: 'DELETE', Enter: 'CONFIRM',
};
const labels = {
  DOT: {symbol: '·', label: 'Dot', key: '→'}, DASH: {symbol: '−', label: 'Dash', key: '←'},
  DELETE: {symbol: '⌫', label: 'Delete', key: 'Backspace'}, CONFIRM: {symbol: '↵', label: 'Confirm letter', key: 'Enter'},
};
const repeatSpeedKey = 'ghostwire:repeat-speed';

function loadRepeatSpeed() {
  try {
    const speed = Number(localStorage.getItem(repeatSpeedKey));
    if (speed >= 1 && speed <= 4) return speed;
  } catch { /* Repeat controls also work without browser storage. */ }
  return 3;
}

export function AudioControls({audio}: {audio: RadioAudio}) {
  return <div className="audio">
    <button type="button" className="ghost" onClick={audio.toggle} aria-pressed={audio.enabled}>
      {audio.enabled ? 'Mute audio' : 'Enable audio'}
    </button>
    <label>Volume <input type="range" min="0" max="1" step=".05" value={audio.volume}
      onChange={event => { audio.unlock(); audio.setVolume(Number(event.target.value)); }} /></label>
  </div>;
}

export function MorseConsole({disabled, onRadio, children, resetKey}: {
  disabled?: boolean; onRadio?: (event: RadioEvent) => void; resetKey?: string;
  children: (input: Input, clear: () => void) => ReactNode;
}) {
  const audio = useRadioAudio(true);
  const [input, setInput] = useState(emptyInput);
  const draft = useRef(input);
  const [latest, setLatest] = useState<Command>();
  const [repeatSpeed, setRepeatSpeed] = useState(loadRepeatSpeed);
  const apply = (command: Command) => {
    if (disabled) return;
    setLatest(command);
    const next = enter(draft.current, command);
    draft.current = next;
    setInput(next);
    if (next.event) {audio.play(next.event); onRadio?.(next.event);}
  };
  const {press, release, clear: stopRepeats} = usePaddleRepeat(apply, repeatSpeed, disabled);
  const serial = useSerial((command, action) => {
    if (action === 'release') release(`usb:${command}`);
    else press(command, action === 'press' ? `usb:${command}` : undefined);
  }, audio.unlock, () => stopRepeats('usb'));

  useEffect(() => {
    const keydown = (event: KeyboardEvent) => {
      if (disabled || event.defaultPrevented || event.ctrlKey || event.altKey || event.metaKey) return;
      const command = keys[event.key];
      if (!command) return;
      const target = event.target instanceof HTMLElement ? event.target : null;
      if (target?.closest('input,select,textarea,[contenteditable]:not([contenteditable="false"])')) return;
      const control = target?.closest<HTMLElement>('button,a,summary');
      if (command === 'CONFIRM' && control) return;
      event.preventDefault();
      if (event.repeat) return;
      control?.blur();
      audio.unlock();
      press(command, `keyboard:${event.code || event.key}`);
    };
    const keyup = (event: KeyboardEvent) => release(`keyboard:${event.code || event.key}`);
    const blur = () => stopRepeats('keyboard');
    window.addEventListener('keydown', keydown);
    window.addEventListener('keyup', keyup);
    window.addEventListener('blur', blur);
    return () => {
      window.removeEventListener('keydown', keydown);
      window.removeEventListener('keyup', keyup);
      window.removeEventListener('blur', blur);
    };
  }, [disabled, audio.unlock, press, release, stopRepeats]);

  const clear = () => {stopRepeats(); draft.current = emptyInput; setInput(emptyInput); setLatest(undefined);};
  useEffect(() => {
    stopRepeats();
    draft.current = emptyInput;
    setInput(emptyInput);
    setLatest(undefined);
  }, [resetKey, stopRepeats]);
  return <section className="panel console">
    <div className="panel-head"><h2>Morse console</h2><span className="indicator" data-on={serial.state === 'connected'}>
      {serial.state === 'connected' ? 'ESP32 connected' : serial.state === 'opening' ? 'Opening port' : serial.state === 'closing' ? 'Closing port' : 'Keyboard ready'}
    </span></div>
    <div className="serial-bar">
      <button className="ghost" type="button" disabled={!serial.supported || serial.state === 'opening' || serial.state === 'closing'}
        onClick={event => {
          if (event.detail) event.currentTarget.blur();
          void (serial.state === 'connected' ? serial.disconnect() : serial.connect());
        }}>
        {serial.state === 'connected' ? 'Disconnect ESP32' : 'Connect ESP32'}
      </button>
      {serial.last && <small>Last USB command · {serial.last}</small>}
    </div>
    {!serial.supported && <p className="hint">USB requires desktop Chrome or Edge over HTTPS or localhost. Keyboard and buttons still work.</p>}
    {serial.error && <p role="alert" className="error">{serial.error}</p>}
    <div className="screen" aria-live="polite">
      <div><small>Current letter</small><strong className="symbols">{input.symbols.replaceAll('.', '·').replaceAll('-', '−') || '—'}</strong></div>
      <div><small>Decoded word</small><strong>{input.word || '—'}</strong></div>
    </div>
    {input.error && <p role="status" className="error">{input.error}</p>}
    <div className="keypad">{commands.map(command => <button key={command} type="button" disabled={disabled}
      data-last={latest === command} onClick={event => { event.currentTarget.blur(); audio.unlock(); apply(command); }}>
      <strong>{labels[command].symbol}</strong><span>{labels[command].label}</span><kbd>{labels[command].key}</kbd>
    </button>)}</div>
    <label className="repeat-speed">
      <span>Repeat speed</span>
      <input type="range" min="1" max="4" step=".5" value={repeatSpeed} aria-label="Repeat speed"
        aria-valuetext={`${repeatSpeed} repeats per second`} onChange={event => {
          const speed = Number(event.target.value);
          setRepeatSpeed(speed);
          try {localStorage.setItem(repeatSpeedKey, String(speed));} catch { /* Optional preference storage. */ }
        }}/>
      <span>{repeatSpeed}/s</span>
    </label>
    {children(input, clear)}
    <AudioControls audio={audio}/>
  </section>;
}

export function CipherReference({showMorse = false}: {showMorse?: boolean}) {
  return <section className="panel reference">
    <h2>{showMorse ? 'Field reference' : 'Cipher reference'}</h2>
    {showMorse && <><p>Morse encodes letters as dots and dashes. Ciphers transform the letters of a word.</p>
      <dl className="morse-chart">{morseChart.map(([letter, code]) => <div key={letter}><dt>{letter}</dt><dd>{code.replaceAll('.', '·').replaceAll('-', '−')}</dd></div>)}</dl></>}
    <details open={showMorse}><summary>Reverse Word and Atbash</summary>
      <p><strong>Reverse Word</strong> reads the word backwards. <code>RADIO → OIDAR</code></p>
      <p><strong>Atbash</strong> swaps each letter with its opposite in the alphabet.</p>
      <dl className="atbash">{[...alphabet].map((letter, i) => <div key={letter}><dt>{letter}</dt><dd>{alphabet[25-i]}</dd></div>)}</dl>
    </details>
  </section>;
}

const exercises = ['E', 'T', 'SOS', 'HELLO', 'RADIO'];
export function Practice() {
  const [exercise, setExercise] = useState('SOS');
  return <>
    <div className="page-title"><p className="eyebrow">Training frequency</p><h1>Morse practice</h1>
      <p>Key in the dots and dashes, then confirm each letter. Use the ESP32, your keyboard, or the on-screen keys.</p></div>
    <div className="two-col">
      <MorseConsole>{(input, clear) => <div className="console-actions">
        <button className="ghost" type="button" onClick={event => {clear(); event.currentTarget.blur();}}>Clear word</button>
        {input.word === exercise && !input.symbols && <strong role="status" className="success">Exercise complete · {exercise}</strong>}
      </div>}</MorseConsole>
      <section className="panel"><h2>Practice drill</h2>
        <label>Choose a word <select value={exercise} onChange={event => {setExercise(event.target.value); event.currentTarget.blur();}}>
          {exercises.map(word => <option key={word}>{word}</option>)}</select></label>
        <div className="target">{exercise}</div>
        <p>Dots are short tones. Dashes are long tones. Confirm plays a soft tick. Deleting a symbol plays one low tone, and deleting a letter plays two descending tones.</p>
      </section>
      <CipherReference showMorse />
    </div>
  </>;
}
