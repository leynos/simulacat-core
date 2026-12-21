/**
 * @file Check the active HTTP loggers before exposing a protected listener.
 *
 * Server startup uses this guard to reject tracing settings that could expose
 * sensitive headers before the request observer can redact them.
 */
import {createRequire} from 'node:module';
import {z} from 'zod';

const sources = [
  {owner: 'router', namespaces: ['router', 'router:layer', 'router:route']},
  {owner: 'body-parser', namespaces: ['body-parser:json', 'body-parser:urlencoded']},
  {owner: 'finalhandler', namespaces: ['finalhandler']}
];
const enabledSchema = z.function({input: [z.string()], output: z.boolean()});

// Isolated installs can have multiple debug copies. Each caches selectors
// even if process.env.DEBUG has been cleared since Express was loaded.
/** Find the active logger for one HTTP package. */
function activeLogger(owner: string) {
  const local = createRequire(import.meta.url);
  const foundation = createRequire(local.resolve('@simulacrum/foundation-simulator'));
  const express = createRequire(foundation.resolve('express'));
  const transport = createRequire(express.resolve(owner));
  const logger = transport('debug');
  return enabledSchema.parse(logger.enabled);
}

/**
 * Fail before opening the listener, without changing other servers' loggers.
 * @throws Error if upstream request tracing could expose protected requests.
 */
export function assertPrivateTransport() {
  for (const {owner, namespaces} of sources) {
    const enabled = activeLogger(owner);
    if (namespaces.some((name) => enabled(name))) {
      throw new Error('Disable HTTP request tracing before starting a protected simulation');
    }
  }
}
