/** @file Serve one seeded history using Simulacat's process protocol. */
import {gitHistory} from '../src/git-history.ts';

const path = Bun.argv[2];
if (!path) throw new Error('Expected a seed file');
const server = Bun.serve({hostname: '127.0.0.1', port: 0, fetch: gitHistory(await Bun.file(path).json())});
console.log(JSON.stringify({event: 'listening', port: server.port}));
