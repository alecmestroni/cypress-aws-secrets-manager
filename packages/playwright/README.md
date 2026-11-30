# playwright-aws-secrets-manager

Load one AWS Secrets Manager secret (a JSON object of key/value pairs) before Playwright evaluates the rest of its config. Read it from `process.env`, also in `playwright.config`, from `getSecrets()` or from the `secrets` fixture. Each run fetches it again. No file on disk holds it, unless you set `localDir` for a local copy.

The AWS login and the local copy come from [`aws-secrets-manager-core`](https://github.com/alecmestroni/cypress-aws-secrets-manager/tree/main/packages/core#readme), the same engine as the Cypress plugin.

## Install

```bash
npm install --save-dev playwright-aws-secrets-manager
```

Needs Node 22 or later (the AWS SDK that the core uses needs it from January 2027) and `@playwright/test` 1.40 or later (peer dependency). Before the 1.0.0 release, the end-to-end test passed on 1.40.0, also on Node 22.0.0.

## Log in

The package uses your AWS login, and never logs you in. With AWS SSO, log in once:

```bash
aws sso login --profile my-sso-profile
```

The login lasts as long as your AWS administrator set, 8 hours by default. Every run on the machine
uses it: Playwright, Mocha, Cypress and the AWS CLI. When it ends, the run stops with the command to copy.
See [How long a login lasts](https://github.com/alecmestroni/cypress-aws-secrets-manager/tree/main/packages/core#how-long-a-login-lasts), and the
[login script](https://github.com/alecmestroni/cypress-aws-secrets-manager/tree/main/packages/core#login-scripts) that logs in only when the session has ended.

## Configuration

Create `aws-secrets.config.js` (or `.cjs`, `.mjs` or `.json`) in the folder where you run Playwright, or in a parent folder up to the repository root. Outside a repository, the search stops at the nearest folder with `package.json`. A config in a subfolder, such as `tests/playwright/`, finds the file at the root. The nearest folder wins. In one folder, the first file in that order wins.

```js
// aws-secrets.config.js
module.exports = {
  secretName: 'my-team/e2e', // name or full ARN
  region: 'eu-west-1',
  strategy: 'multi', // profile | default | unset | credentials | multi
  localDir: '.aws-secrets' // optional local copy
}
```

A `.js`, `.cjs` or `.mjs` file may export a function, sync or async, that returns the options. A `.js` file in a package with `"type": "module"` may use `export default`. A relative `localDir` or `pathToCredentials` starts from the folder of the file.

Options: `secretName`, `region`, `strategy`, `profile`, `pathToCredentials`, `kmsKeyId`, `localDir`, `baseDir`, `silent`, `logger`, `override` and `allowUnsafeKeys` (see below). The core documents the login strategies.

### Environment overrides and precedence

Lowest first: the file, then the options passed in code, then the environment. CI can change a value on the command line.

| Variable | Option |
| --- | --- |
| `AWS_SECRETS_NAME` | `secretName` |
| `AWS_SECRETS_REGION` | `region` |
| `AWS_SECRETS_PROFILE` | `profile` |
| `AWS_SSO_STRATEGY` | `strategy` |
| `AWS_SECRETS_LOCAL_DIR` | `localDir` |
| `ENV_LOG_MODE=silent` | `silent: true` |

`secretName` and `region` are required, and `strategy` must be one of the five. The error names the key and the places to set it.

## One line: import the register

```ts
// playwright.config.ts
import 'playwright-aws-secrets-manager/register'
import { defineConfig } from '@playwright/test'

export default defineConfig({
  use: { baseURL: process.env.BASE_URL }
})
```

In a CommonJS config, write `require('playwright-aws-secrets-manager/register')` on the first line.

The register loads the secret synchronously, so the rest of the config can read it: `baseURL`, headers, and your own `globalSetup`. Playwright evaluates the config in the runner, and again in each worker. The runner loads the secret. Each worker inherits it and reuses it: no worker calls AWS.

Put the import first:

- In an ES module, every import runs before the code of the file, so the register runs before `dotenv.config()` wherever you call it. The register then cannot see options that dotenv loads: keep `secretName` and `region` in `aws-secrets.config.json`.
- dotenv never replaces a variable that exists. With the register first, a stale value in an old `.env` file cannot hide the fresh secret, and dotenv still loads the other keys of `.env`.

The search for `aws-secrets.config.*` starts in `process.cwd()`. If you run Playwright from a folder outside the tree of that file, give the folder in code instead of the import: `loadSecretsSync({ baseDir: __dirname })`, or `import.meta.dirname` in an ES module.

### The global setup, the other way

```js
// playwright.config.js (CommonJS)
const { defineConfig } = require('@playwright/test')

module.exports = defineConfig({
  globalSetup: require.resolve('playwright-aws-secrets-manager/global-setup')
})
```

In an ES module or TypeScript config, `require.resolve` may not exist. Use `createRequire(import.meta.url)` from `node:module`, or plain `require.resolve` if your TypeScript config compiles to CommonJS.

The global setup runs in the runner, before any worker starts, so the tests and the fixtures read the secret. The config file itself cannot: Playwright evaluates it before the global setup runs. The search starts in the folder of the Playwright config file (`FullConfig.configFile`), else in `process.cwd()`. When the config also imports the register, the global setup finds the loaded secret and calls nothing.

### Why not a setup project?

A setup project (project `dependencies`) runs inside a worker. Playwright forks each worker with a copy of the runner's `process.env` at that moment. A change a worker makes to its own `process.env` never reaches the other workers or the runner. The register and the global setup run in the runner itself, before the fork, so every worker inherits the values.

## The `secrets` fixture

```ts
import { test, expect } from 'playwright-aws-secrets-manager/test'

test('uses a secret', async ({ secrets }) => {
  expect(typeof secrets.API_TOKEN).toBe('string')
})
```

`test` is the `@playwright/test` `test`, extended with a worker-scoped `secrets` fixture of type `Record<string, unknown>`. It returns `getSecrets()`.

The fixture is computed once per worker. After `updateSecret()` in a test, call `getSecrets()` to read the new values.

## The programmatic API

```js
const { loadSecretsSync, loadSecrets, getSecrets, updateSecret } = require('playwright-aws-secrets-manager')
```

The main entry does not load `@playwright/test`, so a config file can load it without side effects.

- `loadSecretsSync(options?)` is what the register calls. It loads the secret in a child process, waits for it, fills `process.env` and returns the secret. It reuses the secret that this process or a parent process loaded for the same name and region. It cannot take a `logger`, because a function cannot reach the child process: set the logger in `aws-secrets.config.js`.
- `loadSecrets(options?)` is the async form, for your own global setup. It always loads the secret.
- `getSecrets()` returns the parsed secret: from memory in the process that loaded it, else from `process.env.AWS_SECRETS_JSON`. It throws when nothing loaded it.
- `updateSecret(values, options?)` merges `values` into the stored secret and the local copy, then refreshes `AWS_SECRETS_JSON`, the in-memory copy and `process.env` of this process. Other workers keep the values they started with. When the options name another secret than the loaded one, it updates that secret and its local copy only: `process.env` and `getSecrets()` keep the loaded secret.

```js
// global-setup.js, a custom setup
const { loadSecrets } = require('playwright-aws-secrets-manager')

module.exports = async () => {
  await loadSecrets({ localDir: '.aws-secrets', silent: true })
}
```

### What goes into `process.env`

- Each key, as text. A number or a boolean gives its text (`8443`, `true`), an array or an object its JSON. A `null` value stays out. `getSecrets()` and the fixture keep the original types.
- A variable that already holds another value is never overwritten, unless `override: true`. One warning lists the skipped keys by name, never by value.
- A key that is not a valid variable name is skipped too: an empty name, or one with `=` or a NUL character. The same warning lists it.
- A key that makes programs run code is skipped, in any case: `NODE_OPTIONS`, `BASH_ENV`, `PATH`, `LD_PRELOAD`, `GIT_SSH_COMMAND`, every `NPM_CONFIG_*`, `BASH_FUNC_*`, `GIT_CONFIG*` and `DYLD_*` name, and the others that the core [lists](https://github.com/alecmestroni/cypress-aws-secrets-manager/tree/main/packages/core#for-wrapper-authors). Each child process would run what its value says. A second warning lists these keys by name, and `getSecrets()` and the fixture still return them. To put one in `process.env` all the same, list it: `allowUnsafeKeys: ['NODE_OPTIONS']`.
- The core writes its progress lines and its status line to stderr, never to stdout, so `--reporter=json` keeps stdout to itself. `silent: true` keeps the status line only. This package prints only the warnings above.
- `updateSecret` replaces the variables this package set earlier, also in a worker, where the runner set them. It never replaces one that a person changed, unless `override: true`.
- The whole secret goes into `AWS_SECRETS_JSON`, so `getSecrets()` works in every worker and child process. Its region and name go into `AWS_SECRETS_SOURCE`, so a child process reuses only the same secret. A variable holds about 128 KB on Linux: keep the secret smaller.

## Security notes

- No secret value is printed: not in logs, not in error messages.
- The child process sends the secret back on a private pipe, never on stdout or stderr.
- The local copy (`localDir`) is plaintext. Add the folder to `.gitignore`.
- `AWS_SECRETS_JSON` holds every value and every child process inherits it. Do not print `process.env`, and do not upload it with a trace or a report.
- Do not commit credentials files. Prefer SSO profiles.
- The package skips the variable names that it knows run code, but other programs read other names. Who can
  write the secret can set a variable in every process that loads it: give that access only to people you trust.

## License

MIT
