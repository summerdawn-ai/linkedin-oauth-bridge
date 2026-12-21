# LinkedIn OAuth Bridge

A small Azure Function that exchanges a LinkedIn authorization code for an access token on behalf of a self-hosted application.

[![Build and deploy](https://github.com/summerdawn-ai/linkedin-oauth-bridge/actions/workflows/deploy.yml/badge.svg?branch=main)](https://github.com/summerdawn-ai/linkedin-oauth-bridge/actions/workflows/deploy.yml)
[Deployment history](https://github.com/summerdawn-ai/linkedin-oauth-bridge/deployments) · [Reported version](https://auth.summerdawn.ai/linkedin/version)

## Overview

LinkedIn requires the application's client secret for its standard [authorization code flow](https://learn.microsoft.com/en-us/linkedin/shared/authentication/authorization-code-flow). Shipping a shared secret with every installation would expose it. The bridge keeps that secret in Azure. It only participates in the code exchange.

### Features

- **One operation** — exchanges a single-use code for the configured LinkedIn app and redirect URI
- **Direct data access** — the installation calls LinkedIn's APIs directly after sign-in
- **Public deployments** — each production build embeds the source commit and checks it on the public host after deployment

## Getting Started

### Inspect the service

1. Open the [reported version](https://auth.summerdawn.ai/linkedin/version) and follow its source link.
2. Match the commit to the latest successful [production deployment](https://github.com/summerdawn-ai/linkedin-oauth-bridge/deployments).
3. Review [the complete handler](src/index.js), [hosting configuration](infra/main.bicep) and [deployment workflow](.github/workflows/deploy.yml).

The bridge sees the authorization code and access token in memory. Its code neither persists nor logs them. Anyone who can change the running service could change that behavior. The public history and reported commit let you inspect the intended deployment. They cannot rule out an out-of-band change in Azure. See [Security](SECURITY.md).

### Exchange a code

The client starts authorization at LinkedIn, receives the callback at its registered URI and validates the single-use `state` against the initiating session. Its backend then sends the following request over HTTPS.

```http
POST /linkedin/oauth/token HTTP/1.1
Host: auth.summerdawn.ai
Content-Type: application/x-www-form-urlencoded

grant_type=authorization_code&code=EXAMPLE
```

Use form encoding for the code. Send only those two fields. The app ID, secret and redirect URI come from server settings. A successful response includes `access_token`, `token_type`, `expires_in` in seconds and, when supplied, `scope`. Verify the member and permissions before replacing a stored login. Keep the token in protected local storage.

The bridge returns generic errors for invalid requests or grants (400), unsupported content types (415), provider failures (502) and unavailable configuration or throttling (503). Restart consent after an uncertain exchange. A code may already have been consumed.

## Architecture

LinkedIn handles consent. The self-hosted backend handles the callback and owns the session. The bridge sends one POST to LinkedIn's fixed token endpoint, with redirects disabled. It provides no browser login page, callback, refresh grant or general-purpose proxy.

The Function App serves `auth.summerdawn.ai` directly. Both routes live under `/linkedin/` so a future reverse proxy can forward them unchanged. See [deployment and domain setup](docs/DEPLOYMENT.md).

## Repository Structure

- [.github](.github/workflows/) — test and production deployment workflow
- [src](src/) — Azure Functions handlers and build revision
- [tests](tests/) — tests with simulated LinkedIn responses
- [infra](infra/) — Azure infrastructure and GitHub deployment identity
- [docs](docs/) — deployment, verification and routing instructions

## Versioning and Releases

The deployed version is the full Git commit SHA. The [workflow](.github/workflows/deploy.yml) tests pull requests and publishes successful builds from `main` once production is configured. Local builds report `local`.

## Development

### Prerequisites

- Node.js 24 and npm
- Azure Functions Core Tools v4 and Azurite for local hosting

### Getting the Code

```bash
git clone https://github.com/summerdawn-ai/linkedin-oauth-bridge.git
cd linkedin-oauth-bridge
npm ci --ignore-scripts
```

### Running Tests

```bash
npm test
```

The tests use synthetic credentials and do not contact LinkedIn. For a local host, copy `local.settings.example.json` to `local.settings.json`, start Azurite in a separate terminal and run `npm start`. Visit [the local version endpoint](http://localhost:7071/linkedin/version). Valid exchange requests return 503 until configured.

## Contributing

See [CONTRIBUTING.md](CONTRIBUTING.md) for contribution guidelines.

## Security

See [SECURITY.md](SECURITY.md) for the trust model and private reporting options.

## License

This project is licensed under the MIT License. See [LICENSE](LICENSE) for details.
