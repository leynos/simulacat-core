/** @file Installer-facing release paths, metadata faults and seed validation. */
import {expect, test} from 'bun:test';
import {release, releaseAssets} from '../src/release-assets.ts';

const seed = {owner: 'org', repo: 'tool', tag: 'v/1', name: 'tool linux', content: 'abc'};
const lookup = 'http://localhost/repos/org/tool/releases/tags/v%2F1';

test('the advertised download matches the digest and the encoded path', async () => {
  const handle = releaseAssets(seed);
  const url = 'http://localhost/org/tool/releases/download/v%2F1/tool%20linux';
  expect(await handle(new Request(lookup)).json()).toEqual({
    tag_name: seed.tag,
    assets: [
      {
        name: seed.name,
        digest: 'sha256:ba7816bf8f01cfea414140de5dae2223b00361a396177a9cb410ff61f20015ad',
        browser_download_url: url
      }
    ]
  });
  expect(await handle(new Request(url)).text()).toBe('abc');
  expect(handle(new Request(`${lookup}x`)).status).toBe(404);
  expect(handle(new Request(`${url}x`)).status).toBe(404);
  expect(handle(new Request(lookup, {method: 'POST'})).status).toBe(405);
});

test.each([null, 'sha256:stale'])('preserves an explicit digest fault %s', async (digest) => {
  const handle = releaseAssets({...seed, digest});
  expect(await handle(new Request(lookup)).json()).toMatchObject({assets: [{digest}]});
});

test('rejects incomplete seeds before starting', () => {
  expect(() => release.parse({})).toThrow();
});
