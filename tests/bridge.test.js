'use strict';

const { test, beforeEach, afterEach, mock } = require('node:test');
const assert = require('node:assert/strict');
const { app, HttpRequest } = require('@azure/functions');

const routes = {};
const register = mock.method(app, 'http', (name, options) => { routes[name] = options; });
require('../src/index.js');
register.mock.restore();

const config = {
  LINKEDIN_CLIENT_ID: 'test-app',
  LINKEDIN_CLIENT_SECRET: 'secret-for-tests',
  LINKEDIN_REDIRECT_URI: 'https://example.invalid/callback'
};
const body = 'grant_type=authorization_code&code=test%2B%26%3D';
function call(data = body, headers = {}, query = '') {
  return routes.exchange.handler(new HttpRequest({
    method: 'POST', url: 'https://example.invalid/linkedin/oauth/token' + query,
    headers: { 'content-type': 'application/x-www-form-urlencoded; charset=UTF-8', ...headers },
    body: { string: data }
  }));
}

let upstream;
beforeEach(() => {
  Object.assign(process.env, config);
  upstream = mock.method(globalThis, 'fetch', async () => { throw Error('No real HTTP permitted'); });
});
afterEach(() => { upstream.mock.restore(); });

test('registers only the two public routes and exposes the source revision', async () => {
  assert.deepEqual(Object.keys(routes).sort(), ['exchange', 'version']);
  assert.equal(routes.exchange.route, 'linkedin/oauth/token');
  assert.deepEqual(routes.exchange.methods, ['POST']);
  assert.equal(routes.version.route, 'linkedin/version');
  assert.deepEqual(routes.version.methods, ['GET']);
  const result = await routes.version.handler();
  assert.equal(result.jsonBody.commit, require('../src/revision.json').commit);
  assert.equal(result.headers['Cache-Control'], 'no-store');
  assert.equal(upstream.mock.callCount(), 0);
});

test('exchanges once with the fixed endpoint and returns only the allowed fields', async () => {
  const data = { access_token: 'example', expires_in: 31535999, scope: 'r_dma_portability_3rd_party' };
  upstream.mock.mockImplementation(async () => Response.json({ ...data, refresh_token: 'discard', debug: 'discard' }));
  const result = await call(body, { cookie: 'ignore' });
  assert.equal(upstream.mock.callCount(), 1);
  const [url, options] = upstream.mock.calls[0].arguments;
  assert.equal(url, 'https://www.linkedin.com/oauth/v2/accessToken');
  assert.equal(options.method, 'POST');
  assert.equal(options.redirect, 'error');
  assert.equal(options.headers, undefined);
  assert.deepEqual(Object.fromEntries(options.body), {
    grant_type: 'authorization_code', code: 'test+&=', client_id: config.LINKEDIN_CLIENT_ID,
    client_secret: config.LINKEDIN_CLIENT_SECRET, redirect_uri: config.LINKEDIN_REDIRECT_URI
  });
  assert.equal(result.status, 200);
  assert.deepEqual(result.jsonBody, { ...data, token_type: 'Bearer' });
  assert.equal(result.headers['Cache-Control'], 'no-store');
});

test('rejects missing, duplicate, unsupported and oversized parameters before contacting LinkedIn', async () => {
  for (const input of ['', 'code=test', 'grant_type=refresh_token&code=x', 'grant_type=authorization_code&code=',
    body + '&code=x', body + '&client_id=id', body + '&redirect_uri=https://example.invalid',
    body + '&client_secret=x', body + '&url=other', body + 'x'.repeat(8192), body + '%0a']) {
    assert.equal((await call(input)).status, 400);
  }
  assert.equal((await call(body, {}, '?code=x')).status, 400);
  assert.equal((await call(body, { origin: 'https://example.invalid' })).status, 400);
  assert.equal((await call(body, { authorization: 'Bearer x' })).status, 400);
  assert.equal((await call(body, { 'content-type': 'application/json' })).status, 415);
  assert.equal(upstream.mock.callCount(), 0);
});

test('stays disabled until all settings exist', async () => {
  for (const key of Object.keys(config)) {
    delete process.env[key];
    assert.equal((await call()).status, 503);
    process.env[key] = config[key];
  }
  assert.equal(upstream.mock.callCount(), 0);
});

test('redacts provider errors, malformed responses and network exceptions without retries', async () => {
  for (const [response, expected] of [
    [Response.json({ error: 'invalid_grant', error_description: 'private' }, { status: 400 }), 400],
    [Response.json({ error: 'invalid_client', error_description: 'private' }, { status: 401 }), 502],
    [new Response('private', { status: 429 }), 503], [new Response('private'), 502],
    [Response.json({ access_token: 'private', expires_in: -1 }), 502],
    [Response.json({ expires_in: 10 }), 502], [null, 502]
  ]) {
    upstream.mock.mockImplementation(async () => { if (!response) throw Error('private'); return response; });
    const count = upstream.mock.callCount();
    const result = await call();
    assert.equal(upstream.mock.callCount(), count + 1);
    assert.equal(result.status, expected);
    assert.equal(result.headers['Cache-Control'], 'no-store');
    assert.doesNotMatch(JSON.stringify(result), /private|secret-for-tests/);
  }
});
