# LinkedIn OAuth Bridge

A small Azure Function that exchanges a LinkedIn authorization code for an access token on behalf of a self-hosted application.

## Overview

LinkedIn requires the application's client secret for its standard [authorization code flow](https://learn.microsoft.com/en-us/linkedin/shared/authentication/authorization-code-flow). Shipping a shared secret with every installation would expose it. The bridge keeps that secret in Azure. It only participates in the code exchange.

### Features

- **Code Exchange** — exchanges a single-use code for the configured LinkedIn app and redirect URI
- **Direct Data Access** — the installation calls LinkedIn's APIs directly after sign-in
- **Public Deployments** — each production build embeds the source commit and checks it on the public host after deployment

## Getting Started

### Inspect the Deployment

1. Open the [reported version](https://auth.summerdawn.ai/linkedin/version) and follow its source link.
2. Match the commit to the latest successful [production deployment](https://github.com/summerdawn-ai/linkedin-oauth-bridge/deployments).
3. Review [the complete handler](src/index.js), [hosting configuration](infra/main.bicep) and [deployment workflow](.github/workflows/deploy-evelyn.yml).

The bridge handles the code and access token in memory without logging or storing them. The reported commit and deployment history show what GitHub deployed. An operator with Azure access could still change the running service.

### Client Authorization

The Client opens LinkedIn in the user's browser and receives the callback. Its backend uses the bridge once to exchange the authorization code. The Client then calls LinkedIn directly.

#### Start Authorization

Obtain the public LinkedIn client ID, registered redirect URI, approved scope and bridge base URL from the bridge operator. The client ID and redirect URI must match the bridge configuration. The client secret stays on the bridge.

1. Start the callback handler before opening the browser. The example uses `https://localhost:52381/linkedin/callback`, so the browser and handler must run on the same machine. Listen only on loopback and use a certificate the browser trusts.
2. Generate a fresh, unpredictable `state` for each attempt, for example 32 cryptographically random bytes encoded as hex. Bind it to the initiating session and give it a short expiry.
3. Open the following URL in the user's browser with `CLIENT_ID` and `STATE` replaced. Use a URL builder to encode each value once. The example requests LinkedIn Member Data Portability access.

```text
https://www.linkedin.com/oauth/v2/authorization?response_type=code&client_id=CLIENT_ID&redirect_uri=https%3A%2F%2Flocalhost%3A52381%2Flinkedin%2Fcallback&scope=r_dma_portability_3rd_party&state=STATE
```

See [LinkedIn's authorization code flow](https://learn.microsoft.com/en-us/linkedin/shared/authentication/authorization-code-flow) for the authorization parameters and consent errors.

#### Handle the Callback

On success, the browser sends a request like this to the Client.

```http
GET /linkedin/callback?code=AUTHORIZATION_CODE&state=STATE HTTP/1.1
Host: localhost:52381
```

Require exactly one matching, unexpired `state` for this session and consume it atomically. Reject unsolicited or repeated callbacks. If LinkedIn returns `error` or there is no single nonempty `code`, stop. Keep callback query strings out of logs.

#### Exchange the Code

Immediately send the decoded code from the Client backend to the operator's bridge base URL plus `/linkedin/oauth/token`. Form-encode both fields. The example uses the current Azure deployment.

```http
POST /linkedin/oauth/token HTTP/1.1
Host: auth.summerdawn.ai
Content-Type: application/x-www-form-urlencoded

grant_type=authorization_code&code=AUTHORIZATION_CODE
```

Send only these two fields. The bridge rejects requests with a query string, an `Origin` header or an `Authorization` header. If the exchange times out, start a new authorization attempt because the code may already have been used.

On HTTP 200, read `access_token`, `token_type`, `expires_in` (seconds) and optional `scope`. Use `Authorization: Bearer ACCESS_TOKEN` over HTTPS directly with LinkedIn. Verify the expected member and required access before replacing any saved login. Store the token and expiry in protected local storage. The bridge returns no refresh token. Repeat authorization when access expires or is revoked.

The bridge returns generic errors for invalid requests or grants (400), unsupported content types (415), provider failures (502) and unavailable configuration or throttling (503).

## Architecture

The Client owns the browser session and callback. The bridge sends one POST to LinkedIn’s fixed token endpoint with redirects disabled.

```mermaid
sequenceDiagram
    actor U as User
    participant C as Client
    participant B as Browser
    participant L as LinkedIn
    participant A as OAuth Bridge (Azure)

    C->>C: Prepare callback and generate single-use state
    C->>B: Open LinkedIn authorization URL
    B->>L: Request code with client ID, redirect URI, scope and state
    opt Sign-in or consent required
        L->>U: Prompt in browser
        U->>L: Sign in and allow access
    end
    L-->>B: Redirect to registered callback with code and state
    B->>C: GET callback with code and state
    C->>C: Validate and consume state

    rect rgba(80, 145, 230, 0.12)
        Note over C,A: One-time token exchange
        C->>A: POST /linkedin/oauth/token with grant type and code
        A->>L: Exchange code using client ID, secret and redirect URI
        L-->>A: Token response
        A-->>C: Access token, expiry and scope if supplied
    end

    rect rgba(50, 175, 110, 0.12)
        Note over C,L: Direct API access
        C->>L: Verify member and permissions
        L-->>C: Member data
        C->>C: Store verified token and expiry securely
        C->>L: Request data with bearer token
        L-->>C: Member data
    end
```

The exchange endpoint is public. Anyone who obtains a valid, unused code for the configured app and redirect URI can redeem it. The bridge cannot authenticate individual installations. Keep codes and tokens out of logs and use a callback you control.

Both routes live under `/linkedin/` so a future reverse proxy can forward them unchanged. See [deployment and domain setup](docs/DEPLOYMENT.md).

## Repository Structure

- [.github](.github/) — GitHub Actions workflow for testing and deploying the bridge
- [src](src/) — Azure Functions handlers and build revision
- [tests](tests/) — unit tests with simulated LinkedIn responses
- [infra](infra/) — Bicep template for the Function App, storage and deployment identity
- [docs](docs/) — deployment and domain setup

The repository root doubles as the Azure Functions app root. Keeping [package.json](package.json) and [package-lock.json](package-lock.json) beside [host.json](host.json) lets local development and deployment use the same layout. The package entry point loads [src/index.js](src/index.js).

## Versioning and Releases

[![Build and deploy](https://github.com/summerdawn-ai/linkedin-oauth-bridge/actions/workflows/deploy-evelyn.yml/badge.svg?branch=main)](https://github.com/summerdawn-ai/linkedin-oauth-bridge/actions/workflows/deploy-evelyn.yml)
[Deployment history](https://github.com/summerdawn-ai/linkedin-oauth-bridge/deployments) · [Reported version](https://auth.summerdawn.ai/linkedin/version)

The deployed version is the full Git commit SHA. The [workflow](.github/workflows/deploy-evelyn.yml) tests pull requests and publishes successful builds from `main` once production is configured. Local builds report `local`.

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

The tests use synthetic credentials and do not contact LinkedIn.

### Running Locally

Copy `local.settings.example.json` to `local.settings.json`, start Azurite in a separate terminal and run `npm start`. Visit [the local version endpoint](http://localhost:7071/linkedin/version). Valid exchange requests return 503 until configured.

## Contributing

Issues and pull requests are welcome. Fork the repository, create a focused branch, and run `npm test` with synthetic data. Explain what changed and why in your pull request.

## Security

[Report vulnerabilities privately on GitHub](https://github.com/summerdawn-ai/linkedin-oauth-bridge/security/advisories/new). Include the affected commit and steps to reproduce with synthetic data. Keep real authorization codes, tokens and client secrets out of reports.

## License

This project is licensed under the MIT License. See [LICENSE.md](LICENSE.md) for details.
