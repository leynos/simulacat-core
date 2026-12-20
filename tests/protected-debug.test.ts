/** @file Capture upstream diagnostics in a fresh process before debug loads. */
import {expect, it} from 'bun:test';

const probe = `
if(process.env.PRELOAD) {
  await import('@simulacrum/foundation-simulator');
  delete process.env.DEBUG;
}
const {simulation} = await import('./src/index.ts');
let app;
try {
  app = simulation(process.env.PROTECTED ? {comments:{}} : {});
} catch (error) {
  if (error.message !== 'Disable HTTP request tracing before starting a protected simulation') throw error;
  console.log('refused');
}
if (app) {
  const server = await app.listen(0);
  try {
    await fetch('http://localhost:' + server.port + '/health?q=query-sentinel', {
      method: 'POST',
      headers: {'content-type': 'application/json; charset=utf-8; p=header-sentinel'},
      body: '{}'
    });
    console.log('served');
  } finally {
    await server.ensureClose();
  }
}
`;

/** Run with startup-time debug selection and collect both streams. */
async function capture(debug: string, protectedMode = true, preload = false) {
  const child = Bun.spawn([process.execPath, '-e', probe], {
    env: {...process.env, DEBUG: debug, PRELOAD: preload ? '1' : '', PROTECTED: protectedMode ? '1' : ''},
    stdout: 'pipe',
    stderr: 'pipe'
  });
  const [status, output, diagnostics] = await Promise.all([
    child.exited,
    new Response(child.stdout).text(),
    new Response(child.stderr).text()
  ]);
  expect(status).toBe(0);
  return {output, diagnostics};
}

for (const namespace of ['router', 'body-parser:json', 'body-parser:*', '*,-other']) {
  it(`blocks upstream request tracing with DEBUG=${namespace}`, async () => {
    const {output, diagnostics} = await capture(namespace);
    expect(diagnostics).not.toContain('sentinel');
    expect(output.trim()).toBe('refused');
  });
}

it('leaves unprotected tracing available and unrelated namespaces alone', async () => {
  const plain = await capture('router,body-parser:json', false);
  expect(plain.diagnostics).toContain('query-sentinel');
  expect(plain.diagnostics).toContain('header-sentinel');
  const unrelated = await capture('example:*');
  expect(unrelated.output.trim()).toBe('served');
}, 20_000);

it('rejects preloaded HTTP tracing even after DEBUG is removed', async () => {
  const {output, diagnostics} = await capture('router,body-parser:json', true, true);
  expect(diagnostics).not.toContain('sentinel');
  expect(output.trim()).toBe('refused');
});

it('keeps comment handling on the inspected foundation transport', async () => {
  // A second Express import can bind to a different, already tracing router.
  const parser = new Bun.Transpiler({loader: 'ts'});
  for (const file of ['src/extend-api.ts', 'src/rest/comments.ts']) {
    const source = await Bun.file(file).text();
    const imports = parser.scanImports(source).map((entry) => entry.path);
    expect(imports).not.toContain('express');
    expect(imports).not.toContain('router');
  }
});
