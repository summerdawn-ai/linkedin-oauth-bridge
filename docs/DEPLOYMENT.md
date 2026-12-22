# Production deployment

The Evelyn deployment uses the Function App’s Azure hostname. A custom domain is optional. The deployment stack tracks the bridge resources separately from the other applications in the Evelyn resource group.

## 1. Prepare GitHub

Clone the repository and run the setup commands from its root in PowerShell 7.

```powershell
gh repo clone summerdawn-ai/linkedin-oauth-bridge
Set-Location linkedin-oauth-bridge
```

On pushes to `main`, GitHub Actions runs the tests and compiles the Bicep template. The workflow skips deployment until you set the `AZURE_FUNCTIONAPP_NAME` repository variable. Run the infrastructure deployment once from your workstation. After setup, the workflow deploys only the Function code.

Under **Settings → Environments**, create `production`, restrict deployment to the `main` branch and protect the branch against unreviewed changes. A workflow with access to production can change code that handles tokens. Enable private vulnerability reporting in the repository's security settings.

## 2. Provision once

Use PowerShell 7 with GitHub CLI, Azure CLI and Bicep. Sign in with `gh auth login` and `az login` as needed. Check the target subscription and region before creating resources. The provisioning account needs permission to create resources and assign Azure roles. The example uses the existing Evelyn resource group in Switzerland North. A different supported region can be selected before provisioning.

```powershell
az account show --query "{subscription:name,id:id}" -o table
az functionapp list-flexconsumption-locations --query "[].name" -o table
```

For a new GitHub.com repository using [immutable OIDC subjects](https://docs.github.com/en/actions/reference/security/oidc#immutable-subject-claims), derive the subject with the repository's actual numeric IDs. If the organization customized its OIDC template, use the exact subject for the `production` environment instead.

```powershell
$ErrorActionPreference = 'Stop'
$repo = 'summerdawn-ai/linkedin-oauth-bridge'
$rg = 'rg-summerdawn-evelyn'
$base = 'summerdawn-evelyn-linkedin-bridge'
$r = gh api "repos/$repo" | ConvertFrom-Json
if (!$r.id -or !$r.owner.id -or $r.full_name -cne $repo) { throw 'Check the repository and GitHub account' }
$subject = 'repo:{0}@{1}/{2}@{3}:environment:production' -f $r.owner.login, $r.owner.id, $r.name, $r.id
$out = az stack group create --resource-group $rg --name "stack-$base" `
  --action-on-unmanage detachAll --deny-settings-mode none `
  --template-file infra/main.bicep --parameters "githubSubject=$subject" `
  "baseName=$base" storageName=stevelynlinkedinbridge --query outputs -o json | ConvertFrom-Json
if ($LASTEXITCODE -or !$out.hostname.value) { throw 'Check the Azure deployment' }
$out.hostname.value
```

Bicep creates a Linux Flex Consumption plan, a Node.js 24 Function App, dedicated host and package storage, and separate runtime and deployment identities. The GitHub identity has Website Contributor on the Function App only. Storage uses managed identity. The template does not create Application Insights or store a LinkedIn secret.

The stack leaves resources in place when they leave its management (`detachAll`). This is a bootstrap template. Reapplying it may replace app settings. Review the Azure change preview and preserve any manually configured settings before a subsequent infrastructure deployment. The GitHub workflow deploys only the code.

## 3. Bind the domain (optional)

1. In the new Function App, open **Settings → Custom domains → Add custom domain**. Enter `auth.summerdawn.ai`. Choose **App Service Managed Certificate** and **SNI SSL**.
2. Check existing DNS records before editing the zone. Set the `auth` CNAME to the exact hostname from `$out.hostname.value` and `asuid.auth` TXT to the verification ID shown by Azure. Follow the values in the portal if it requests additional validation.
3. Validate, add the binding and wait for a trusted certificate. Keep the validation record. Do not enable a CDN or proxy that captures request bodies.

See [Azure's site-scoped certificate instructions](https://learn.microsoft.com/en-us/azure/azure-functions/flex-consumption-how-to#configure-site-scoped-certificates).

## 4. Deploy without LinkedIn credentials

In the same PowerShell session, save the five public identifiers as **repository variables**. The job checks the app name before it enters the production environment. Allow time for Azure role assignments to propagate.

```powershell
gh variable set AZURE_CLIENT_ID --repo $repo --body $out.clientId.value
gh variable set AZURE_TENANT_ID --repo $repo --body $out.tenantId.value
gh variable set AZURE_SUBSCRIPTION_ID --repo $repo --body $out.subscriptionId.value
gh variable set AZURE_FUNCTIONAPP_HOSTNAME --repo $repo --body $out.hostname.value
gh variable set AZURE_FUNCTIONAPP_NAME --repo $repo --body $out.appNameForDeployment.value
gh workflow run deploy-evelyn.yml --ref main --repo $repo
```

Open [Actions](https://github.com/summerdawn-ai/linkedin-oauth-bridge/actions/workflows/deploy-evelyn.yml). The workflow installs locked dependencies with lifecycle scripts disabled and packages only the runtime files. It publishes using OIDC, then checks the live commit. Confirm independently after the run succeeds.

```powershell
$version = Invoke-RestMethod "https://$($out.hostname.value)/linkedin/version"
$version
if ($version.commit -ne (git rev-parse HEAD)) { throw 'Unexpected public revision' }
```

The exchange remains disabled until configured. Test with a synthetic request before adding credentials. Expect HTTP 503.

```powershell
$r = Invoke-WebRequest "https://$($out.hostname.value)/linkedin/oauth/token" -Method Post -Body @{grant_type='authorization_code'; code='fixture-only'} -SkipHttpErrorCheck
if ($r.StatusCode -ne 503) { throw 'Check the deployment and app settings' }
```

## 5. Enable the exchange

Confirm the registered callback and the self-hosted client's ability to receive and validate it first. The bridge has no callback route. The token URL is never the redirect URI. The same fixed URI must be registered with LinkedIn, used during consent and supplied at exchange time. A shared app cannot accept arbitrary installation URLs through this service.

Under **Function App → Settings → Environment variables**, add the following application settings in Azure and save. Use only a controlled HTTPS callback or a loopback URI explicitly supported and registered for this flow. Keep secret values out of Git, shell history and GitHub Actions.

| Setting | Value |
| --- | --- |
| `LINKEDIN_CLIENT_ID` | Approved LinkedIn application's client ID |
| `LINKEDIN_REDIRECT_URI` | Exact registered URI including scheme, port and path |
| `LINKEDIN_CLIENT_SECRET` | LinkedIn application's client secret |

Check end-to-end consent from a controlled installation. Confirm the client validates state, checks identity and scope, then stores the access token locally. Keep HTTP body logging disabled. Removing the secret disables new exchanges after configuration takes effect. To roll back the code, revert the affected commit on `main` through the usual review process.

## Moving behind YARP

Bind the public hostname and certificate at the proxy during the cutover. Route only `POST /linkedin/oauth/token` and `GET /linkedin/version` on `auth.summerdawn.ai` to the Function App's Azure hostname over HTTPS. Preserve both paths and the form body. Use the upstream host for TLS and routing. Do not forward cookies or authorization headers. Disable caching and body capture. Reserve the remaining paths for the future authorization server.

Verify both endpoints after changing DNS. Restrict direct origin access when the proxy has a stable network identity. Document the extra TLS termination point in the public trust model. The public URLs and the separate LinkedIn redirect URI stay unchanged.
