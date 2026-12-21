# Security Policy

## Reporting a Vulnerability

Use [private vulnerability reporting](https://github.com/summerdawn-ai/linkedin-oauth-bridge/security/advisories/new) when enabled or email security@summerdawn.ai. Include reproduction steps with synthetic values. Never include a real authorization code, token, client secret, callback URL with parameters or unredacted network capture.

## Trust Model

An operator with deployment access can change the service. The reported revision and GitHub history are evidence of a deployment, not independent runtime attestation. Inspect the workflow and changes to it as carefully as changes to the handler.

This endpoint is public. A caller holding a valid, unused authorization code issued to the configured client and redirect URI can redeem it. The bridge cannot authenticate a self-hosted installation or stop a stolen code from being redeemed first. Origin checks reduce accidental browser use and are not authentication. Only use a redirect URI whose callback delivery you have verified. Reject unsolicited and replayed callbacks at the client, bind the flow to the initiating session and verify the resulting member identity. Prefer direct native PKCE when available.

The code sends credentials only to LinkedIn's fixed HTTPS token endpoint and returns the access token to the caller. It omits refresh tokens and suppresses upstream diagnostics. No code or token belongs in a request URL, log, metric, trace, support ticket or workflow. Azure platform metadata, DNS, network and deployment records may still exist. Keep application and proxy body capture disabled. A future TLS-terminating proxy will also be trusted with the exchange.

Before opening access, review the shared registration's permitted use with LinkedIn, protect the production environment, and choose abuse controls appropriate to the traffic. A secret embedded in a distributed client would be public. If compromise is suspected, disable exchanges, rotate the client secret and revoke affected grants with LinkedIn.
