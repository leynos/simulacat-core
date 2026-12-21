#!/usr/bin/env node
/** @file Launch an installed simulation with simulacat-core-seeded --seed seed.json. */
// oxlint-disable-next-line typescript/no-require-imports -- Node runs this CommonJS executable directly.
const {readFileSync} = require('node:fs');
// oxlint-disable-next-line typescript/no-require-imports -- Use the same built package as the default CLI.
const {simulation} = require('../dist/index.cjs');

/** Validate before opening a socket and report the address assigned by the OS. */
async function startSeededServer() {
  const [option, filename] = process.argv.slice(2);
  if (option !== '--seed' || process.argv.length !== 4) {
    throw new Error('Usage: simulacat-core-seeded --seed seed.json');
  }
  const initialState = JSON.parse(readFileSync(filename, 'utf8'));
  // simulation treats falsy values as an omitted seed.
  if (!initialState) {
    throw new Error('Expected a JSON seed object');
  }
  const host = '127.0.0.1';
  const {port, ensureClose} = await simulation({initialState}).listen(0, host);
  let closing = false;
  /** Both signals can arrive while the server is draining. */
  const stop = () => {
    if (!closing) {
      closing = true;
      void ensureClose();
    }
  };
  process.on('SIGTERM', stop);
  process.on('SIGINT', stop);
  console.log(JSON.stringify({event: 'listening', host, port, url: `http://${host}:${port}`}));
}

/** Report bind errors without suppressing the fatal exit from the foundation listener. */
const reportStartupError = (error) => {
  console.error('Cannot start seeded simulation:', error.message);
};

/** CommonJS requires an async boundary for startup errors. */
async function main() {
  process.once('uncaughtExceptionMonitor', reportStartupError);
  try {
    await startSeededServer();
  } catch (error) {
    reportStartupError(error);
    process.exitCode = 1;
  } finally {
    process.off('uncaughtExceptionMonitor', reportStartupError);
  }
}

// oxlint-disable-next-line unicorn/prefer-top-level-await -- Node CommonJS executables cannot use top-level await.
void main();
