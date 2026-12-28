import { setTimeout as sleep } from 'timers/promises';

const SHOW_CURSOR = '\x1B[?25h';
const EXIT_SIGNALS: NodeJS.Signals[] = ['SIGINT', 'SIGTERM', 'SIGHUP'];

const showCursor = () => {
  if (process.stdout.isTTY) process.stdout.write(SHOW_CURSOR);
};

// End with the signal itself, so that the shell and git see the interrupt.
const exitOnSignal = (signal: NodeJS.Signals) => {
  showCursor();
  process.off(signal, exitOnSignal);
  process.kill(process.pid, signal);
};

// Prompts and spinners hide the cursor. The `exit` event also covers each
// `process.exit()`, but a signal ends the process without that event.
export const restoreCursorOnExit = () => {
  process.on('exit', showCursor);
  for (const signal of EXIT_SIGNALS) process.on(signal, exitOnSignal);
};

// With `onlyFirst`, the second interrupt ends the process again.
export const ignoreInterruptsDuring = async <T>(
  run: () => Promise<T>,
  { onlyFirst = false } = {}
): Promise<T> => {
  const stopIgnoring = () => {
    process.off('SIGINT', exitOnSignal);
    process.on('SIGINT', exitOnSignal);
    process.off('SIGINT', ignoreInterrupt);
  };
  const ignoreInterrupt = () => {
    if (onlyFirst) stopIgnoring();
  };
  process.on('SIGINT', ignoreInterrupt);
  process.off('SIGINT', exitOnSignal);

  try {
    return await run();
  } finally {
    stopIgnoring();
  }
};

// Keys typed while a command ran would answer the next prompt. That prompt
// turns the raw mode off again.
export const dropTypedKeys = async () => {
  const { stdin } = process;
  if (!stdin.isTTY) return;

  stdin.setRawMode(true);
  stdin.resume();
  await sleep(50);
  stdin.pause();
};
