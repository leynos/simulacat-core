/** @file Checks installed CLI validation and legacy port selection without opening sockets. */
import assert from 'node:assert/strict';
import {writeFile} from 'node:fs/promises';
import path from 'node:path';
import type {ExampleFixture} from './documented-example-fixture.ts';
import {runDocumentedCommand} from './documented-examples-process.ts';

// Intercept the last step before binding. An invalid seed must never reach it.
const listenProbe = `
const {Server} = require('node:net');
const fs = require('node:fs');
// Permission bits alone cannot deny a privileged test runner.
const read = fs.readFileSync;
fs.readFileSync = function (file, ...args) {
  if (file === 'unreadable.json') throw new Error('EACCES: permission denied');
  return read.call(this, file, ...args);
};
const listen = Server.prototype.listen;
Server.prototype.listen = function (port, ...args) {
  if (process.env.PROBE === 'bind-error') {
    process.nextTick(() => this.emit('error', new Error('EADDRINUSE: probe bind failure')));
    return this;
  }
  if (process.env.PROBE === 'address') {
    const assert = require('node:assert/strict');
    const write = process.stdout.write.bind(process.stdout);
    process.stdout.write = (chunk, ...rest) => {
      const ready = JSON.parse(String(chunk));
      assert.equal(this.listening, true);
      assert.equal(port, 0);
      assert.equal(this.address().address, '127.0.0.1');
      assert.equal(this.address().port, ready.port);
      assert.equal(ready.host, this.address().address);
      fs.writeFileSync('listening.json', String(chunk));
      return write(chunk, ...rest);
    };
    return listen.call(this, port, ...args);
  }
  console.log('listen attempted on ' + port);
  process.exit(0);
};
`;

/** Runs the package manager's installed command from the isolated consumer. */
const probeLauncher = (fixture: ExampleFixture, args: string[], port?: string) => {
  const env: NodeJS.ProcessEnv & {PORT?: string} = {
    ...fixture.environment,
    NODE_OPTIONS: '--require=./listen-probe.cjs'
  };
  if (port === undefined) {
    delete env.PORT;
  } else {
    env.PORT = port;
  }
  return runDocumentedCommand({
    command: process.execPath,
    args: ['run', ...args],
    cwd: fixture.consumerPath,
    env,
    label: 'installed launcher',
    timeoutMs: 15_000
  });
};

/** Checks the original command and rejects bad seeds before the first listen attempt.
 * @param fixture External consumer with both commands installed from the archive.
 * @rejects If writing a fixture fails or an installed command violates its contract.
 */
export const checkInstalledLaunchers = async (fixture: ExampleFixture): Promise<void> => {
  await writeFile(path.join(fixture.consumerPath, 'listen-probe.cjs'), listenProbe);
  for (const port of [undefined, '4321']) {
    const result = await probeLauncher(fixture, ['simulacat-core'], port);
    assert.equal(result.stdout.trim(), `listen attempted on ${port ?? '3300'}`);
  }

  const command = 'simulacat-core-seeded';
  await assert.rejects(probeLauncher(fixture, [command]), /Usage: simulacat-core-seeded/);
  await checkSeedErrors(fixture, command);
  await checkBindFailure(fixture, command);
};

/** Exercise file, parser and store failures with the same pre-bind guard. */
const checkSeedErrors = async (fixture: ExampleFixture, command: string): Promise<void> => {
  const filename = 'invalid.json';
  for (const seed of [undefined, '{', 'null', '{"repositories":42}']) {
    if (seed !== undefined) {
      await writeFile(path.join(fixture.consumerPath, filename), seed);
    }
    await assert.rejects(
      probeLauncher(fixture, [command, '--seed', filename]),
      /failed with exit 1\n\n[\s\S]*Cannot start seeded simulation: \S/
    );
  }
  const repo = {owner: 'test-org', name: 'test-repo'};
  const seed = {users: [], organizations: [], repositories: [repo, repo], branches: [], blobs: []};
  const file = path.join(fixture.consumerPath, filename);
  await writeFile(file, JSON.stringify(seed));
  const args = [command, '--seed', filename];
  await assert.rejects(probeLauncher(fixture, args), /failed with exit 1\n\n[\s\S]*Duplicate key/);
  await writeFile(path.join(fixture.consumerPath, 'unreadable.json'), JSON.stringify(seed));
  await assert.rejects(
    probeLauncher(fixture, [command, '--seed', 'unreadable.json']),
    /failed with exit 1\n\n[\s\S]*EACCES/
  );
};

/** Simulate an asynchronous socket error without reserving a fixed port. */
const checkBindFailure = async (fixture: ExampleFixture, command: string): Promise<void> => {
  const filename = 'bind.json';
  const seed = {users: [], organizations: [], repositories: [], branches: [], blobs: []};
  await writeFile(path.join(fixture.consumerPath, filename), JSON.stringify(seed));
  const environment = {...fixture.environment, PROBE: 'bind-error'};
  await assert.rejects(
    probeLauncher({...fixture, environment}, [command, '--seed', filename]),
    /failed with exit 1\n\n[\s\S]*EADDRINUSE: probe bind failure/
  );
};
