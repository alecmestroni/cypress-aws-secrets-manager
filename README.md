# Handle AWS Secrets easily in your tests

Load your test secrets from AWS Secrets Manager into Cypress, Mocha, Playwright or any Node process. Log
in to AWS once a day, then run your tests as usual: each run reads the latest version of the secret. No
file on disk holds the secrets, and nobody needs to see them.

| Package | npm | For |
| --- | --- | --- |
| [`cypress-aws-secrets-manager`](packages/cypress/README.md) | [![npm](https://img.shields.io/npm/v/cypress-aws-secrets-manager)](https://www.npmjs.com/package/cypress-aws-secrets-manager) | Cypress: merges the secret into `config.env`, and gives an `updateSecret` task. |
| [`mocha-aws-secrets-manager`](packages/mocha/README.md) | [![npm](https://img.shields.io/npm/v/mocha-aws-secrets-manager)](https://www.npmjs.com/package/mocha-aws-secrets-manager) | Mocha: one line in `.mocharc.js` loads the secret before Mocha loads a test file. |
| [`playwright-aws-secrets-manager`](packages/playwright/README.md) | [![npm](https://img.shields.io/npm/v/playwright-aws-secrets-manager)](https://www.npmjs.com/package/playwright-aws-secrets-manager) | Playwright: one import in `playwright.config` loads the secret, and a `secrets` fixture. |
| [`aws-secrets-manager-core`](packages/core/README.md) | [![npm](https://img.shields.io/npm/v/aws-secrets-manager-core)](https://www.npmjs.com/package/aws-secrets-manager-core) | Any other runner, a script or a tool. The engine of the three packages above, with the login scripts. |

Install the package of your runner: it brings the core with it. Every package needs Node 22 or later.
Each README gives the full setup.

## How it works

1. You log in to AWS once a day: `aws sso login --profile my-sso-profile`. The session stays on your
   machine, and every runner uses it.
2. You run your tests as usual. Before the first test, the package reads the latest version of the
   secret, in one AWS call. The workers of a run reuse it.
3. Your tests read the values: from `process.env` with Mocha and Playwright, with `cy.env()` in
   Cypress. The logs print the key names, never a value.

## Quick start

### Cypress

```bash
npm install --save-dev cypress-aws-secrets-manager
```

```js
// cypress.config.js
const { defineConfig } = require('cypress')

module.exports = defineConfig({
  e2e: {
    async setupNodeEvents(on, config) {
      const { getSecretFromAWS } = require('cypress-aws-secrets-manager')
      config.env = await getSecretFromAWS(config.env, __dirname)
      require('cypress-aws-secrets-manager/tasks')(on, config)
      return config
    }
  },
  env: {
    AWS_SECRET_MANAGER_CONFIG: { secretName: 'my-team/e2e', region: 'eu-west-1', profile: 'my-sso-profile' }
  }
})
```

### Mocha

```bash
npm install --save-dev mocha-aws-secrets-manager
```

```js
// aws-secrets.config.js
module.exports = { secretName: 'my-team/e2e', region: 'eu-west-1', profile: 'my-sso-profile' }
```

```js
// .mocharc.js: the first line
require('mocha-aws-secrets-manager/register')
```

### Playwright

```bash
npm install --save-dev playwright-aws-secrets-manager
```

```js
// aws-secrets.config.js
module.exports = { secretName: 'my-team/e2e', region: 'eu-west-1', profile: 'my-sso-profile' }
```

```ts
// playwright.config.ts: the first line
import 'playwright-aws-secrets-manager/register'
```

### Any other Node process

```bash
npm install --save-dev aws-secrets-manager-core
```

```js
// load-secrets.js, with the same aws-secrets.config.js
const core = require('aws-secrets-manager-core')

const reply = core.loadSync({ baseDir: __dirname })
if (!reply.reused) core.publishToEnv(reply.secrets, { source: reply.options })
```

Then log in, and run your tests:

```bash
aws sso login --profile my-sso-profile
```

## What every package does

- Each run reads the secret again. No file on disk holds it, unless you ask for the local copy.
- Five ways to get AWS credentials: an AWS SSO profile, the `default` SSO profile, the default
  credential chain of the AWS SDK, a credentials file, or `multi`, which tries them in turn.
- An optional local copy of the secret, readable by your user only, that wins over AWS. You can work
  offline, and a short AWS login lasts for the whole test session.
- `updateSecret` merges new values into the stored secret.
- No secret value ever reaches the logs: they print the key names only.

## Login scripts

`aws-secrets-manager-core` ships bash scripts that log you in with AWS SSO or with an assumed role,
only when needed, then run your test command. You copy one settings file into your project, and the
login logic stays in `node_modules`, so `npm update` brings its fixes. See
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

Each package has its own version number. A push to `main` publishes each version that npm does not
have yet, the core first.

## License

MIT

## THE JOB IS DONE!

Happy testing to everyone!

ALEC-JS

<h3 align="center">
🙌 Donate to support my work & further development! 🙌
</h3>

<h3 align="center">
  <a href="https://paypal.me/AlecMestroni?country.x=IT&locale.x=it_IT">
    <img src="https://raw.githubusercontent.com/alecmestroni/cypress-xray-junit-reporter/main/img/badge.svg" width="111" align="center" />
  </a>
</h3>
