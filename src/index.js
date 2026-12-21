'use strict';

const { app } = require('@azure/functions');
const { commit } = require('./revision.json');

const endpoint = 'https://www.linkedin.com/oauth/v2/accessToken';
const source = 'https://github.com/summerdawn-ai/linkedin-oauth-bridge';

function reply(status, jsonBody) {
  return {
    status, jsonBody,
    headers: { 'Cache-Control': 'no-store', 'Pragma': 'no-cache', 'X-Content-Type-Options': 'nosniff' }
  };
}

async function exchange(request) {
  const invalid = () => reply(400, { error: 'invalid_request' });
  // Only the installed client's backend should call this endpoint.
  if (request.headers.has('origin') || request.headers.has('authorization') ||
      new URL(request.url).search) return invalid();
  const type = request.headers.get('content-type')?.split(';')[0].trim().toLowerCase();
  if (type !== 'application/x-www-form-urlencoded') return reply(415, { error: 'invalid_request' });
  if (Number(request.headers.get('content-length')) > 8192) return invalid();

  const text = await request.text().catch(() => null);
  if (!text || Buffer.byteLength(text) > 8192) return invalid();
  const form = new URLSearchParams(text);
  const code = form.get('code');
  if (form.size !== 2 || form.get('grant_type') !== 'authorization_code' ||
      !code || /[\s\x00-\x1f\x7f]/.test(code)) return invalid();

  const { LINKEDIN_CLIENT_ID, LINKEDIN_CLIENT_SECRET, LINKEDIN_REDIRECT_URI } = process.env;
  if (!LINKEDIN_CLIENT_ID || !LINKEDIN_CLIENT_SECRET || !LINKEDIN_REDIRECT_URI) {
    return reply(503, { error: 'temporarily_unavailable' });
  }

  // Never forward caller headers, choose a caller-specified URL or retry a single-use code.
  try {
    const result = await fetch(endpoint, {
      method: 'POST',
      redirect: 'error',
      signal: AbortSignal.timeout(10000),
      body: new URLSearchParams({
        grant_type: 'authorization_code',
        code,
        client_id: LINKEDIN_CLIENT_ID,
        client_secret: LINKEDIN_CLIENT_SECRET,
        redirect_uri: LINKEDIN_REDIRECT_URI
      })
    });
    if (result.status === 429) return reply(503, { error: 'temporarily_unavailable' });
    const data = await result.json();
    if (result.status === 400 && data?.error === 'invalid_grant') {
      return reply(400, { error: 'invalid_grant' });
    }
    if (result.ok && typeof data?.access_token === 'string' && data.access_token.trim() &&
        Number.isSafeInteger(data.expires_in) && data.expires_in > 0) {
      return reply(200, {
        access_token: data.access_token,
        token_type: 'Bearer',
        expires_in: data.expires_in,
        ...(typeof data.scope === 'string' && { scope: data.scope })
      });
    }
  } catch {
    // Exceptions and provider error bodies can contain credentials.
  }
  return reply(502, { error: 'server_error' });
}

app.http('exchange', {
  route: 'linkedin/oauth/token', methods: ['POST'], authLevel: 'anonymous', handler: exchange
});

app.http('version', {
  route: 'linkedin/version', methods: ['GET'], authLevel: 'anonymous',
  handler: async () => reply(200, { commit, source: commit === 'local' ? source : source + '/commit/' + commit })
});
