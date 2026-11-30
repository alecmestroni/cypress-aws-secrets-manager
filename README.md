# cypress-aws-secrets-manager

Load one AWS Secrets Manager secret, a JSON object of key/value pairs, into your tests. Each runner
has its own package, and every package uses the same core.

| Package | For | Folder |
| --- | --- | --- |
| [`cypress-aws-secrets-manager`](packages/cypress/README.md) | Cypress: merges the secret into `config.env`. | `packages/cypress` |
| [`mocha-aws-secrets-manager`](packages/mocha/README.md) | Mocha: one line in `.mocharc.js` loads the secret before Mocha loads a test file. | `packages/mocha` |
| [`playwright-aws-secrets-manager`](packages/playwright/README.md) | Playwright: one import loads the secret before the rest of `playwright.config` runs, and a worker-scoped `secrets` fixture. | `packages/playwright` |
| [`aws-secrets-manager-core`](packages/core/README.md) | The AWS logic and the login scripts. A wrapper installs it for you. | `packages/core` |

Install the package of your runner. It brings the core with it. Every package needs Node 22 or later.

```bash
npm install --save-dev cypress-aws-secrets-manager
```

## What every package does

- Each run fetches the secret again. No file on disk holds it, unless you ask for the local copy.
- Five ways to get AWS credentials: an SSO profile, the `default` profile, the AWS SDK default
  chain, a credentials file, or `multi`, which tries them in turn.
- An optional local copy of the secret, owner-only, that wins over AWS. A team can work offline,
  and CI can skip the AWS call.
- `updateSecret` merges new values into the stored secret.
- No secret value ever reaches the logs: they print key names only.

## Login scripts

`aws-secrets-manager-core` ships bash scripts that log you in with AWS SSO or with an assumed role,
then run your test command. You copy one settings file into your project, and the login logic stays
in `node_modules`, so `npm update` brings its fixes. See
[Login scripts](packages/core/README.md#login-scripts).

## Upgrading from 2.x

Read [MIGRATION.md](MIGRATION.md). The [changelog](CHANGELOG.md) lists every change.

## Development

The repository is an npm workspace. `npm ci` at the root links the four packages to each other.

```bash
npm ci
npm test                 # the unit tests of every package, with AWS mocked
npm run e2e -- all       # packs the tarballs and runs each runner against a stub Secrets Manager
node scripts/check-lockfile.js
```

The Cypress specs of the plugin live in a separate project:

```bash
cd packages/cypress/test && npm ci && npm run cy:run
```

Each package has its own version number. A push to `main` publishes each version that npm does
not have yet, the core first.

## License

MIT
