# Contributing to LinkedIn OAuth Bridge

See [Development](README.md#development) for setup. Branch from `main`, keep changes small and run `npm test` before opening a pull request. Include a regression test for fixes and describe any change to the request, response or deployment contract.

Use synthetic test data. Keep the destination, app and redirect URI outside caller control. Avoid logging request or response content, including on error paths. Report vulnerabilities privately as described in [SECURITY.md](SECURITY.md).
