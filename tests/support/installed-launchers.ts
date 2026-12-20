/** @file Checks installed CLI validation and legacy port selection against a packed consumer. */
import assert from 'node:assert/strict';
import {writeFile} from 'node:fs/promises';
import path from 'node:path';
import fc from 'fast-check';
import {z} from 'zod';
import {propertyTestSeed} from './property-test-seed.ts';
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
// The package's public require condition and the Node CLI share one CJS module.
if (process.env.PROBE === 'address') {
  const api = require('simulacat-core');
  const simulation = options => {
    const app = api.simulation(options);
    const listen = app.listen.bind(app);
    app.listen = async (...args) => {
      const running = await listen(...args);
      const close = running.ensureClose.bind(running);
      running.ensureClose = () => {
        fs.appendFileSync('close.log', 'ensureClose\\n');
        return close();
      };
      return running;
    };
    return app;
  };
  require.cache[require.resolve('simulacat-core')].exports = {...api, simulation};
}
const listen = Server.prototype.listen;
Server.prototype.listen = function (port, ...args) {
  if (process.env.PROBE === 'bind-error') {
    process.nextTick(() => this.emit('error', new Error('EADDRINUSE: probe bind failure')));
    return this;
  }
  if (['address', 'generated'].includes(process.env.PROBE)) {
    const close = this.close.bind(this);
    this.close = (...options) => {
      fs.appendFileSync('close.log', 'close\\n');
      // Re-enter the signal handler while ensureClose is still active.
      if (process.env.PROBE === 'address') process.emit('SIGTERM');
      return close(...options);
    };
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
      if (process.env.PROBE === 'generated') process.nextTick(() => process.kill(process.pid, 'SIGTERM'));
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
  await checkGeneratedSeeds(fixture, command);
  await writeFile(path.join(fixture.consumerPath, 'close.log'), '');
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
    /failed with exit 1\n\n[\s\S]*Cannot start seeded simulation: EADDRINUSE: probe bind failure/
  );
};

const listeningEvent = z.object({
  event: z.literal('listening'),
  host: z.literal('127.0.0.1'),
  port: z.number().int().positive().max(65_535),
  url: z.string()
});

/** Vary complete seeds and invalid roots while keeping process counts bounded. */
const checkGeneratedSeeds = async (fixture: ExampleFixture, command: string): Promise<void> => {
  const filename = 'generated.json';
  const file = path.join(fixture.consumerPath, filename);
  const args = [command, '--seed', filename];
  const options = {seed: propertyTestSeed, numRuns: 3};
  const jsonArrays = fc.array(fc.jsonValue());
  await fc.assert(
    fc.asyncProperty(fc.integer(), fc.string(), fc.boolean(), jsonArrays, async (number, text, flag, list) => {
      const badCollection = {users: text, organizations: [], repositories: [], branches: [], blobs: []};
      for (const root of [null, number, text, flag, list, badCollection]) {
        await writeFile(file, JSON.stringify(root));
        await assert.rejects(
          probeLauncher(fixture, args),
          /failed with exit 1\n\n[\s\S]*Cannot start seeded simulation: \S/
        );
      }
    }),
    options
  );
  const environment = {...fixture.environment, PROBE: 'generated'};
  await fc.assert(
    fc.asyncProperty(fc.nat(), async (id) => {
      const repo = {owner: 'acme', name: `repo-${id}`};
      const seed = {users: [], organizations: [{login: 'acme'}], repositories: [repo], branches: [], blobs: []};
      await writeFile(file, JSON.stringify(seed));
      for (const port of [undefined, '4321', 'invalid']) {
        const result = await probeLauncher({...fixture, environment}, args, port);
        const event = listeningEvent.parse(JSON.parse(result.stdout));
        assert.equal(event.url, `http://${event.host}:${event.port}`);
      }
    }),
    options
  );
};
