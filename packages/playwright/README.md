# playwright-aws-secrets-manager

Load one AWS Secrets Manager secret (a JSON object of key/value pairs) once, before any Playwright worker starts. Read it from `process.env`, from `getSecrets()` or from the `secrets` fixture.

The AWS login and the local copy come from [`aws-secrets-manager-core`](https://github.com/alecmestroni/cypress-aws-secrets-manager/tree/main/packages/core#readme), the same engine as the Cypress plugin.

## Install

```bash
npm install --save-dev playwright-aws-secrets-manager
```

Needs Node 20 or later (the AWS SDK that the core uses needs it) and `@playwright/test` 1.40 or later (peer dependency). The floor is a safe choice: the package uses only `globalSetup` and worker-scoped fixtures, which are older.

## Configuration

Create `aws-secrets.config.js` (or `.cjs`, `.mjs` or `.json`) in the folder of your Playwright config file. The first file found wins, in that order.

```js
// aws-secrets.config.js
module.exports = {
  secretName: 'my-team/e2e', // name or full ARN
  region: 'eu-west-1',
  strategy: 'multi', // profile | default | unset | credentials | multi
  localDir: '.aws-secrets' // optional local copy
}
```

A `.js`, `.cjs` or `.mjs` file may export a function, sync or async, that returns the options. A `.js` file in a package with `"type": "module"` may use `export default`.

Options: `secretName`, `region`, `strategy`, `profile`, `pathToCredentials`, `kmsKeyId`, `localDir`, `baseDir`, `silent`, `logger`, and `override` (see below). The core documents the login strategies.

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

## Zero code: the global setup

```js
// playwright.config.js (CommonJS)
const { defineConfig } = require('@playwright/test')

module.exports = defineConfig({
  globalSetup: require.resolve('playwright-aws-secrets-manager/global-setup')
})
```

In an ES module or TypeScript config, `require.resolve` may not exist. Use `createRequire`:

```ts
// playwright.config.ts
import { createRequire } from 'node:module'
import { defineConfig } from '@playwright/test'

const require = createRequire(import.meta.url)

export default defineConfig({
  globalSetup: require.resolve('playwright-aws-secrets-manager/global-setup')
})
```

If your TypeScript config compiles to CommonJS, `import.meta` is not available: use plain `require.resolve` as in the first example. Playwright 1.65 also accepts the bare string `'playwright-aws-secrets-manager/global-setup'`, but older versions may not.

The setup runs in the main Playwright process, before any worker starts. It looks for the config file in the folder of the Playwright config file (`FullConfig.configFile`), else in `process.cwd()`.

### Why not a setup project?

A setup project (project `dependencies`) runs inside a worker. Playwright forks each worker with a copy of the runner's `process.env` at that moment. A change a worker makes to its own `process.env` never reaches the other workers or the runner. A global setup runs in the runner process itself, before the fork, so every worker inherits the values.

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
const { loadSecrets, getSecrets, updateSecret } = require('playwright-aws-secrets-manager')
```

The main entry does not load `@playwright/test`, so a config file can load it without side effects.

- `loadSecrets(options?)` resolves the configuration, loads the secret, fills `process.env` and returns the secret. Use it in your own global setup.
- `getSecrets()` returns the parsed secret: from memory in the process that loaded it, else from `process.env.AWS_SECRETS_JSON`. It throws when the setup did not run.
- `updateSecret(values, options?)` merges `values` into the stored secret and the local copy, then refreshes `AWS_SECRETS_JSON`, the in-memory copy and `process.env` of this process. Other workers keep the values they started with.

```js
// global-setup.js, a custom setup
const { loadSecrets } = require('playwright-aws-secrets-manager')

module.exports = async () => {
  await loadSecrets({ localDir: '.aws-secrets', silent: true })
}
```

### What goes into `process.env`

- Each key whose value is a string. Numbers, booleans, arrays and objects do not.
- An existing variable is never overwritten, unless `override: true`. One warning lists the skipped keys by name, never by value.
- A key that is not a valid variable name is skipped too: an empty name, or one with `=` or a NUL character. The same warning lists it.
- The core prints one summary line when it loads the secret. This package prints only that warning.
- `updateSecret` replaces the variables this package set earlier, also in a worker, where the global setup set them. It never replaces one that a person changed, unless `override: true`.
- The whole secret goes into `AWS_SECRETS_JSON`, so `getSecrets()` works in every worker and child process, non-string values included. A variable holds about 128 KB on Linux: keep the secret smaller.

## Security notes

- No secret value is printed: not in logs, not in error messages.
- The local copy (`localDir`) is plaintext. Add the folder to `.gitignore`.
- `AWS_SECRETS_JSON` holds every value and every child process inherits it. Do not print `process.env`, and do not upload it with a trace or a report.
- Do not commit credentials files. Prefer SSO profiles.

## License

MIT
