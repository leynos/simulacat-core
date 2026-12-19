/** @file Checks installed CLI validation and legacy port selection without opening sockets. */
import assert from 'node:assert/strict';
import {writeFile} from 'node:fs/promises';
import path from 'node:path';
import type {ExampleFixture} from './documented-example-fixture.ts';
import {runDocumentedCommand} from './documented-examples-process.ts';

// Intercept the last step before binding. An invalid seed must never reach it.
const listenProbe = `
require('node:net').Server.prototype.listen = function (port) {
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
};
