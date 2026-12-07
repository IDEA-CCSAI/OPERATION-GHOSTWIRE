export const alphabet = 'ABCDEFGHIJKLMNOPQRSTUVWXYZ';
const patterns = '.- -... -.-. -.. . ..-. --. .... .. .--- -.- .-.. -- -. --- .--. --.- .-. ... - ..- ...- .-- -..- -.-- --..'.split(' ');
export const morseChart = [...alphabet].map((letter, index) => [letter, patterns[index]] as const);
const letters = new Map(morseChart.map(([letter, pattern]) => [pattern, letter]));
export const commands = ['DOT', 'DASH', 'DELETE', 'CONFIRM'] as const;
export const radioEvents = ['DOT', 'DASH', 'LETTER_BOUNDARY', 'DELETE_SYMBOL', 'DELETE_LETTER'] as const;
export type Command = typeof commands[number];
export type RadioEvent = typeof radioEvents[number];
export type Input = {symbols: string; word: string; error: string; event?: RadioEvent};
export const emptyInput: Input = {symbols: '', word: '', error: ''};

export function enter({symbols, word}: Input, command: Command): Input {
  const current = {symbols, word, error: ''};
  if (command === 'DOT' || command === 'DASH') {
    if (symbols.length >= 8) return {...current, error: 'Delete a symbol before adding more.'};
    return {...current, symbols: symbols + (command === 'DOT' ? '.' : '-'), event: command};
  }
  if (command === 'DELETE') {
    if (symbols) return {...current, symbols: symbols.slice(0, -1), event: 'DELETE_SYMBOL'};
    if (word) return {...current, word: word.slice(0, -1), event: 'DELETE_LETTER'};
    return current;
  }
  if (!symbols) return current;
  const letter = letters.get(symbols);
  if (!letter) return {...current, error: 'Unknown letter. Delete symbols and try again.'};
  if (word.length >= 40) return {...current, error: 'Clear the word to enter more letters.'};
  return {symbols: '', word: word + letter, error: '', event: 'LETTER_BOUNDARY'};
}

export type Cipher = 'Atbash' | 'Reverse Word';
export function cipherWord(word: string, cipher: Cipher): string {
  const characters = [...word.toUpperCase()];
  if (cipher === 'Reverse Word') return characters.reverse().join('');
  return characters.map(letter => {
    const position = alphabet.indexOf(letter);
    return position === -1 ? letter : alphabet[25 - position];
  }).join('');
}
