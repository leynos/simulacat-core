/** @file Read-only release fixture for installers that verify a downloaded asset. */
import {z} from 'zod';

const segment = z
  .string()
  .min(1)
  .refine((value) => value !== '.' && value !== '..');
/** Validate a JSON release seed before binding the listener. */
export const release = z.object({
  owner: segment,
  repo: segment,
  tag: segment,
  name: segment,
  content: z.string(),
  digest: z.string().nullable().optional()
});

/**
 * Build a handler for one release.
 * @param seed - Validated release. Omit the digest to compute it or set it to null to simulate missing metadata.
 * @returns A read-only handler for tag lookup and asset download.
 */
export function releaseAssets(seed: z.infer<typeof release>): (request: Request) => Response {
  const {owner, repo, tag, name, content, digest} = seed;
  const base = `/${encodeURIComponent(owner)}/${encodeURIComponent(repo)}/releases`;
  const lookup = `/repos${base}/tags/${encodeURIComponent(tag)}`;
  const download = `${base}/download/${encodeURIComponent(tag)}/${encodeURIComponent(name)}`;
  const published =
    digest === undefined ? `sha256:${new Bun.CryptoHasher('sha256').update(content).digest('hex')}` : digest;
  return (request) => {
    const url = new URL(request.url);
    if (request.method !== 'GET') return new Response(null, {status: 405, headers: {Allow: 'GET'}});
    if (url.pathname === download) {
      return new Response(content, {headers: {'Content-Type': 'application/octet-stream'}});
    }
    if (url.pathname !== lookup) return Response.json({message: 'Not Found'}, {status: 404});
    return Response.json({
      tag_name: tag,
      assets: [{name, digest: published, browser_download_url: `${url.origin}${download}`}]
    });
  };
}

if (import.meta.main) {
  const path = Bun.argv[2];
  if (!path) throw new Error('Expected a release seed file');
  const seed = release.parse(await Bun.file(path).json());
  const server = Bun.serve({
    hostname: '127.0.0.1',
    port: 0,
    fetch: releaseAssets(seed)
  });
  console.log(JSON.stringify({event: 'listening', port: server.port}));
}
