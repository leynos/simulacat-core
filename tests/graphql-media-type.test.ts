/** @file Exercise GraphQL response negotiation through the simulator's HTTP API. */
import {expect, it} from 'bun:test';
import fc from 'fast-check';
import {simulation} from '../src/index.ts';

const query = JSON.stringify({query: '{ __typename }'});

/** Sends one GraphQL query with the requested response media type. */
async function graphqlResponse(port: number | undefined, accept: string): Promise<Response> {
  return fetch(`http://localhost:${port}/graphql`, {
    method: 'POST',
    headers: {'content-type': 'application/json', accept},
    body: query
  });
}

it('negotiates GitHub JSON and ordinary GraphQL responses at the HTTP boundary', async () => {
  const server = await simulation({}).listen(0);
  try {
    for (const accept of [
      'application/vnd.github+json',
      'application/vnd.github.v3+json',
      'application/json',
      'application/xml, application/vnd.github+json; version=3',
      'APPLICATION/VND.GITHUB.V3+JSON; version=3, application/xml'
    ]) {
      const response = await graphqlResponse(server.port, accept);
      expect(response.status).toBe(200);
      expect(response.headers.get('content-type')).toStartWith('application/json');
      expect(await response.json()).toEqual({data: {__typename: 'Query'}});
    }

    const rejected = await graphqlResponse(server.port, 'application/xml');
    expect(rejected.status).toBe(406);
    expect(await rejected.text()).toBe('');
  } finally {
    await server.ensureClose();
  }
});

it('accepts either GitHub JSON type across case, parameters, and list position', async () => {
  const server = await simulation({}).listen(0);
  try {
    await fc.assert(
      fc.asyncProperty(
        fc.constantFrom('application/vnd.github+json', 'application/vnd.github.v3+json'),
        fc.boolean(),
        fc.boolean(),
        fc.boolean(),
        async (mediaType, uppercase, withParameters, prependOtherType) => {
          const selectedType = uppercase ? mediaType.toUpperCase() : mediaType;
          const selectedEntry = withParameters ? `${selectedType}; version=3` : selectedType;
          const accept = prependOtherType ? `application/xml, ${selectedEntry}` : `${selectedEntry}, application/xml`;
          const response = await graphqlResponse(server.port, accept);
          expect(response.status).toBe(200);
          expect(response.headers.get('content-type')).toStartWith('application/json');
          expect(await response.json()).toEqual({data: {__typename: 'Query'}});
        }
      ),
      {numRuns: 32}
    );
  } finally {
    await server.ensureClose();
  }
});
