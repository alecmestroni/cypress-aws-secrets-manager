# Handle AWS Secrets easily with Playwright

Load your test secrets from AWS Secrets Manager into `process.env`, before Playwright evaluates the rest
of its config. Log in to AWS once a day, then run Playwright as usual: each run, or each UI mode
session, reads the latest version of the secret. No file on disk holds the secrets, and nobody needs to
see them.

<h3 align="center">
  <a href="https://www.npmjs.com/package/playwright-aws-secrets-manager">
    <img src="https://img.shields.io/npm/v/playwright-aws-secrets-manager" align="center" />
  </a>
  <a href="https://www.npmjs.com/package/playwright-aws-secrets-manager">
    <img src="https://img.shields.io/npm/dm/playwright-aws-secrets-manager"  align="center" />
  </a>
  <a href="https://paypal.me/AlecMestroni?country.x=IT&locale.x=it_IT">
    <img src="https://raw.githubusercontent.com/alecmestroni/cypress-xray-junit-reporter/main/img/badge.svg" align="center" />
  </a>
</h3>

The same secret also works with [Cypress](https://www.npmjs.com/package/cypress-aws-secrets-manager) and
[Mocha](https://www.npmjs.com/package/mocha-aws-secrets-manager). Every package uses the same engine,
[`aws-secrets-manager-core`](https://www.npmjs.com/package/aws-secrets-manager-core).

## Table of Contents

- [How it works](#how-it-works)
- [Installation](#installation)
- [Quick start](#quick-start)
- [Read the secrets in your tests](#read-the-secrets-in-your-tests)
- [Configuration](#configuration)
  - [Options](#options)
  - [Where the options come from](#where-the-options-come-from)
  - [Login strategies](#login-strategies)
  - [Credentials file](#credentials-file)
- [Log in to AWS](#log-in-to-aws)
- [Where to put the register](#where-to-put-the-register)
- [The global setup, the other way](#the-global-setup-the-other-way)
- [How the secret reaches process.env](#how-the-secret-reaches-processenv)
- [Update a secret](#update-a-secret)
- [Work offline with a local copy](#work-offline-with-a-local-copy)
- [Running on CI](#running-on-ci)
- [Load the secret from your own code](#load-the-secret-from-your-own-code)
- [What you see](#what-you-see)
- [Security notes](#security-notes)
- [Changes](#changes)

## How it works

1. You log in to AWS once a day: `aws sso login --profile my-sso-profile`. The session stays on your
   machine, and every terminal uses it.
2. You run Playwright as usual. One import at the top of `playwright.config` reads the latest version of
   the secret, before the rest of the config runs, and puts each key in `process.env`.
3. The config, the tests and the fixtures read `process.env.MY_KEY`. The workers inherit the secret and
   make no AWS call. The logs print the key names, never a value.

## Installation

```bash
npm install --save-dev playwright-aws-secrets-manager
```

You need:

- `@playwright/test` 1.40 or later.
- Node 22 or later.
- AWS credentials: an AWS SSO profile, which `aws configure sso` of the
  [AWS CLI v2](https://docs.aws.amazon.com/cli/latest/userguide/getting-started-install.html) creates,
  or one of the other [login strategies](#login-strategies).
- A secret of the "key/value" type: a JSON object of key/value pairs. The package refuses a plaintext
  or binary secret, and never prints its value.

CI runs the end-to-end test on the latest Playwright 1.x. Before the 1.0.0 release, it also passed on
Playwright 1.40.0, on Node 22.0.0.

## Quick start

**1. Describe the secret.** Create `aws-secrets.config.js` at the root of your project:

```js
// aws-secrets.config.js
module.exports = {
  secretName: 'my-team/e2e', // the name or the full ARN
  region: 'eu-west-1',
  profile: 'my-sso-profile'
}
```

**2. Load it.** Put this import at the top of `playwright.config.ts`:

```ts
// playwright.config.ts
import 'playwright-aws-secrets-manager/register'
import { defineConfig } from '@playwright/test'

export default defineConfig({
  use: { baseURL: process.env.BASE_URL }
})
```

In a CommonJS config, write `require('playwright-aws-secrets-manager/register')` on the first line.

**3. Log in to AWS:**

```bash
aws sso login --profile my-sso-profile
```

**4. Run Playwright** as usual: `npx playwright test`.

## Read the secrets in your tests

Each key of the secret is in `process.env`, as text, in the config, the tests and the fixtures:

```ts
// tests/api.spec.ts
import { test, expect } from '@playwright/test'

test('the API answers with the key', async ({ request }) => {
  const response = await request.get('/me', { headers: { 'x-api-key': process.env.API_KEY! } })
  expect(response.status()).toBe(200)
})
```

The `secrets` fixture gives the secret with its original types: a number stays a number, an object stays
an object. Import `test` from `playwright-aws-secrets-manager/test`:

```ts
// tests/limits.spec.ts
import { test, expect } from 'playwright-aws-secrets-manager/test'

test('reads the limits', async ({ secrets }) => {
  expect(typeof secrets.API_KEY).toBe('string')
})
```

- That `test` is the `test` of `@playwright/test`, with a worker-scoped `secrets` fixture of type
  `Record<string, unknown>`. That `expect` is the `expect` of `@playwright/test`.
- The fixture is computed once per worker. After `updateSecret()` in a test, call `getSecrets()` to read
  the new values.
- `getSecrets()` returns the same values, outside a fixture. It returns the same object at each call,
  also in a worker, until `updateSecret()` changes the secret:

```ts
import { getSecrets } from 'playwright-aws-secrets-manager'

const { API_KEY, limits } = getSecrets()
```

`getSecrets()` reads the memory of the process that loaded the secret, else the `AWS_SECRETS_JSON`
variable that it inherited. It throws when nothing loaded the secret.

## Configuration

### Options

| Option | Required | Default | Meaning |
| --- | --- | --- | --- |
| `secretName` | Yes | | The secret name, or its full ARN. |
| `region` | Yes | | The AWS region of the secret, such as `eu-west-1`. A text that is no region name, such as `EU-WEST-1`, stops before any AWS call. With an ARN, the package calls the region of the ARN. |
| `strategy` | No | `multi` | How to get AWS credentials. See [Login strategies](#login-strategies). |
| `profile` | No | | The AWS SSO profile of the `profile` strategy. |
| `pathToCredentials` | No | | The file of the `credentials` strategy. See [Credentials file](#credentials-file). |
| `kmsKeyId` | No | | The KMS key that `updateSecret` sends with the new value. Needed for a secret of another AWS account. |
| `localDir` | No | | The folder of the local copy. See [Work offline with a local copy](#work-offline-with-a-local-copy). |
| `baseDir` | No | `process.cwd()` | Where the search for the configuration file starts. |
| `silent` | No | `false` | Hides the progress lines. The status line, the warnings and the errors still print. |
| `logger` | No | stderr | An object with `info` (or `log`), `warn` and `error` functions, such as `console` or a winston or pino logger. The progress lines go to `info`, and the status line to `log` when it works. With the register, set it in the configuration file: the warnings about skipped keys still go to stderr. |
| `override` | No | `false` | Replaces a variable that already holds another value. See [How the secret reaches process.env](#how-the-secret-reaches-processenv). |
| `allowUnsafeKeys` | No | `[]` | The keys that make programs run code, to put in `process.env` all the same, such as `['NODE_OPTIONS']`. |

### Where the options come from

Three sources. A later source wins over an earlier one:

1. **The configuration file:** `aws-secrets.config.js`, `aws-secrets.config.cjs`,
   `aws-secrets.config.mjs` or `aws-secrets.config.json`.
2. **The options in your code**, when you [load the secret from your own code](#load-the-secret-from-your-own-code).
3. **The environment variables**, so CI can change a value on the command line:

| Variable | Option |
| --- | --- |
| `AWS_SECRETS_NAME` | `secretName` |
| `AWS_SECRETS_REGION` | `region` |
| `AWS_SECRETS_PROFILE` | `profile` |
| `AWS_SSO_STRATEGY` | `strategy` |
| `AWS_SECRETS_LOCAL_DIR` | `localDir` |
| `ENV_LOG_MODE=silent` | `silent: true` |

For example: `AWS_SSO_STRATEGY=unset npx playwright test`.

In `AWS_SECRETS_NAME`, `AWS_SECRETS_REGION`, `AWS_SECRETS_PROFILE` and `AWS_SECRETS_LOCAL_DIR`, the text
`false` turns the option off, and the text `true` stops with an error. So `AWS_SECRETS_LOCAL_DIR=false`
turns off the local copy that the configuration file sets. A relative `AWS_SECRETS_LOCAL_DIR` starts
from the folder where you run Playwright.

About the configuration file:

- Put it in the folder where you run Playwright, or in a parent folder up to the root of the repository,
  the folder with `.git`. Outside a repository, the search stops at the nearest folder with
  `package.json`. A Playwright config in a subfolder, such as `tests/playwright/`, finds the file at the
  root. The nearest folder wins. In one folder, the first file in the order above wins.
- A `.js`, `.cjs` or `.mjs` file exports the options, or a function, sync or async, that returns them.
  In a package with `"type": "module"`, a `.js` file must use `export default`, or name the file
  `aws-secrets.config.cjs` and keep `module.exports`.
- A relative `localDir` or `pathToCredentials` starts from the folder of the file.
- All the options can go in the file:

```js
// aws-secrets.config.js
module.exports = {
  secretName: 'my-team/e2e', // required
  region: 'eu-west-1', // required
  strategy: 'multi', // profile | default | unset | credentials | multi
  profile: 'my-sso-profile',
  pathToCredentials: 'aws-credentials.json',
  localDir: '.secrets',
  silent: false,
  override: false,
  allowUnsafeKeys: []
}
```

A missing `secretName` or `region`, or an unknown strategy, stops the run with an error that names the
key and where to set it. A blank string counts as missing:

```text
"secretName" is missing. Set it in one of: aws-secrets.config.js, aws-secrets.config.cjs, aws-secrets.config.mjs, aws-secrets.config.json in "/work/app/e2e" or a parent folder up to "/work/app"; the options passed in code; the environment variable AWS_SECRETS_NAME.
```

### Login strategies

| Strategy | Where the credentials come from |
| --- | --- |
| `profile` | The AWS SSO profile in `profile`. |
| `default` | The AWS SSO profile named `default`. |
| `unset` | The default credential chain of the AWS SDK: the profile in `AWS_PROFILE` when it is set, else the `AWS_ACCESS_KEY_ID`, `AWS_SECRET_ACCESS_KEY` and `AWS_SESSION_TOKEN` variables, then the shared AWS files, then a container or instance role. It reads every profile type. Use it on CI. |
| `credentials` | The file in `pathToCredentials`. |
| `multi` (default) | Tries `profile`, `default`, `unset`, then `credentials`, and stops at the first that works. When all fail, the error gives the reason of each one. |

- `profile` and `default` read AWS SSO profiles only. For a profile with keys, a role or a
  `credential_process`, use `unset` and set `AWS_PROFILE` to the profile name.
- `multi` moves on after any error, also when the login works and the secret does not exist. A later
  attempt can then read the secret with other credentials. Set the strategy to see the AWS error of one
  login.

### Credentials file

The `credentials` strategy reads a JSON or JavaScript file:

```json
{
  "accessKeyId": "AKIA...",
  "secretAccessKey": "...",
  "sessionToken": "..."
}
```

- `sessionToken` is needed for temporary credentials only. A long-term IAM user key has none.
- A `.cjs` file exports the object with `module.exports`, an `.mjs` file with `export default`. A
  `.js` file uses `module.exports`, or `export default` in a package with `"type": "module"`.
- The package reads the file again at each run, so it sees changed credentials.
- Keep the file outside your repository, or add it to `.gitignore`.

## Log in to AWS

The package never logs you in. It uses the login that the AWS CLI keeps.

### Once a day with AWS SSO

```bash
aws configure sso                          # one time: creates the profile
aws sso login --profile my-sso-profile     # once a day
```

- The session lasts as long as your AWS administrator set: 8 hours by default.
- The AWS CLI keeps it in `~/.aws/sso/cache`, so one login serves every terminal and every runner on
  the machine: Playwright, Mocha, Cypress and the AWS CLI.
- When the session ends, the run stops. The first line of the error says so and gives the command to
  copy: `aws sso login --profile my-sso-profile`.

### Or let a script log you in

`aws-secrets-manager-core`, which this package installs, ships two login scripts. Each one logs you in
only when needed, then runs your command:

| Method | Copy this file | What it runs |
| --- | --- | --- |
| AWS SSO | `node_modules/aws-secrets-manager-core/sh/sso/aws_authenticate.sh` | `aws_sso.sh`: logs you in when your SSO session has ended. |
| Assume role | `node_modules/aws-secrets-manager-core/sh/assume_role/aws_authenticate.sh` | `aws_assume_role.sh`: assumes the role of the environment, and logs you in when needed. |

1. Copy the file into your project once:

   ```bash
   cp node_modules/aws-secrets-manager-core/sh/sso/aws_authenticate.sh .
   ```

   With pnpm, run `pnpm add -D aws-secrets-manager-core` first: pnpm puts only your direct
   dependencies at the top of `node_modules`.

2. Fill in your settings in the copy, `AWS_PROFILE_<ENV>` and `ACCOUNT_ID_<ENV>` for each
   environment, and commit it.
3. Start Playwright through it:

   ```json
   {
     "scripts": {
       "test:e2e": "bash aws_authenticate.sh test \"npx playwright test\"",
       "test:ui": "bash aws_authenticate.sh test \"npx playwright test --ui\""
     }
   }
   ```

The first argument names the environment: `test` picks `AWS_PROFILE_TEST` and `ACCOUNT_ID_TEST`. Use
letters, digits and `_` only. The second argument is the command, as one argument. The script splits it
on spaces and runs the words without a shell: quotes inside the command, `&&` and `VAR=value` do not
work, and a `*` expands to the names of the files in the current folder. Put such a command in an npm
script, and pass `"npm run <script>"`.

- Your copy holds only your settings. It runs the login script of the installed package, so
  `npm update` brings its fixes. Nothing is downloaded at run time.
- Read the scripts before the first run, because they run with your AWS credentials.
- `sh aws_authenticate.sh` works too: the copy starts again with bash.
- On Windows, keep LF line ends with this line in your `.gitattributes`: `*.sh text eol=lf`.

The [core README](https://github.com/alecmestroni/cypress-aws-secrets-manager/tree/main/packages/core#login-scripts)
gives all the details: the assume-role settings, the tools that the scripts install, and WSL.

## Where to put the register

The register loads the secret synchronously, so the rest of the config can read it: `baseURL`, headers,
and your own `globalSetup`. Playwright evaluates the config in the runner, and again in each worker. The
runner loads the secret. Each worker inherits it and reuses it: no worker calls AWS.

UI mode (`--ui`), watch mode and the VS Code extension keep one Playwright process for the whole
session. That process loads the secret once, when the session starts, and every run of the session
reuses it. To read a new version of the secret, after a rotation or an `updateSecret()`, restart the
session.

Put the import first:

- In an ES module, every import runs before the code of the file, so the register runs before
  `dotenv.config()` wherever you call it. The register then cannot see options that dotenv loads: keep
  `secretName` and `region` in the configuration file.
- dotenv never replaces a variable that exists. With the register first, a stale value in an old `.env`
  file cannot hide the fresh secret, and dotenv still loads the other keys of `.env`.

The search for the configuration file starts in `process.cwd()`. If you run Playwright from a folder
outside the tree of that file, give the folder in code instead of the import:
`loadSecretsSync({ baseDir: __dirname })`, or `import.meta.dirname` in an ES module. See
[Load the secret from your own code](#load-the-secret-from-your-own-code).

### Why not a setup project?

A setup project (project `dependencies`) runs inside a worker. Playwright starts each worker with a copy
of the `process.env` of the runner at that moment. A change that a worker makes to its own
`process.env` never reaches the other workers or the runner. The register and the global setup run in
the runner itself, before the workers start, so every worker inherits the values.

## The global setup, the other way

Without the register, a global setup can load the secret:

```js
// playwright.config.js (CommonJS)
const { defineConfig } = require('@playwright/test')

module.exports = defineConfig({
  globalSetup: require.resolve('playwright-aws-secrets-manager/global-setup')
})
```

In an ES module or TypeScript config, `require.resolve` may not exist. Use `createRequire(import.meta.url)`
from `node:module`, or plain `require.resolve` if your TypeScript config compiles to CommonJS.

- The global setup runs in the runner, before any worker starts, so the tests and the fixtures read the
  secret. The config file itself cannot: Playwright evaluates it before the global setup runs.
- The search for the configuration file starts in the folder of the Playwright config file, else in
  `process.cwd()`.
- When the config also imports the register, the global setup finds the loaded secret and calls nothing.

## How the secret reaches process.env

- Each key goes into `process.env` as text. A number or a boolean gives its text (`8443`, `true`), an
  object or an array its JSON. `getSecrets()` and the fixture keep the types. A number goes through JavaScript first: `1.0` gives `1`,
  and an integer larger than 2^53 loses its last digits. Store such a value as text in the secret.
- A `null` value stays out. It also removes a variable that still holds the value that the package
  published, as after an update that sets the key to `null`. A variable that you set yourself stays.
- A variable that already holds another value is never overwritten, unless `override: true`. One
  warning lists these keys by name, and names `override: true`. It never prints a value.
- A key that is not a valid variable name is skipped too: an empty name, or one with `=` or a NUL
  character. So are a value with a NUL character, which the system would cut, and the keys
  `AWS_SECRETS_JSON`, `AWS_SECRETS_SOURCE` and `AWS_SECRETS_SKIPPED` in any case, which the package
  sets itself. Another warning lists them by name: `override` cannot place them.
- A key that makes programs run code is skipped, in any case: `NODE_OPTIONS`, `BASH_ENV`, `PATH`,
  `LD_PRELOAD`, `GIT_SSH_COMMAND`, every `NPM_CONFIG_*`, `BASH_FUNC_*`, `GIT_CONFIG*` and `DYLD_*`
  name, and the others that the core
  [lists](https://github.com/alecmestroni/cypress-aws-secrets-manager/tree/main/packages/core#put-the-secret-in-processenv).
  A child process would run what its value says. A warning of its own lists these keys by name, and
  `getSecrets()` and the fixture still return them. To put one in `process.env` all the same, list it:
  `allowUnsafeKeys: ['NODE_OPTIONS']`.
- The whole secret goes into one variable, `AWS_SECRETS_JSON`, so `getSecrets()` works in every worker
  and child process. Its region and name go into `AWS_SECRETS_SOURCE`, so a child process reuses only
  the same secret. AWS limits a secret to 64 KB, and one variable holds 128 KB on Linux, so the workers
  start with any secret. `AWS_SECRETS_SKIPPED` names the skipped keys that `override` or
  `allowUnsafeKeys` can place, never a value.
- One run loads one secret. A second `loadSecretsSync()` with another secret overwrites
  `AWS_SECRETS_JSON`, so `getSecrets()` and the fixture return the last one only, and every worker
  reads both secrets from AWS again. Put the keys in one secret.

## Update a secret

```ts
import { test } from '@playwright/test'
import { updateSecret, getSecrets } from 'playwright-aws-secrets-manager'

test('rotates the token', async () => {
  await updateSecret({ token: 'new-token' })
  const { token } = getSecrets() // the new value
})
```

- It merges the values into the stored secret and returns the response of AWS. It adds a new key, or
  changes the value of a key that exists. A key replaces the stored key as a whole: to change one key
  inside a stored object, pass the whole object, such as `{ db: { ...getSecrets().db, host: 'new-host' } }`.
  In TypeScript, `getSecrets()` types each value as `unknown`, so cast the stored object:
  `{ db: { ...(getSecrets().db as object), host: 'new-host' } }`.
- The options are optional: the package reads the configuration file and the environment variables, as
  the register does. The `secretName` and `region` that you pass win over `AWS_SECRETS_NAME` and
  `AWS_SECRETS_REGION`, so the update goes to the secret that the call names.
- The search for the configuration file starts in the folder where you run Playwright. When the file
  is in a subfolder below it, such as `tests/playwright/`, pass `{ baseDir: __dirname }`
  (`import.meta.dirname` in an ES module): the search then starts in the folder of the spec, and goes
  up.
- With `localDir`, it also rewrites the local copy, so the next run does not load the old values. It
  rewrites the other copy of the same secret too: the copy of the full ARN after an update by name, and
  the copy of the name after an update by full ARN, when AWS gave that ARN for the name. When AWS does
  not tell, that copy stays, and a warning names it. A copy that cannot be written is deleted, with a
  warning, so the next run reads AWS.
- A value that JSON cannot hold, such as `NaN`, a `Map` or a `Set`, stops the update before any AWS
  call, with an error that names its path: `The value of "db.hosts[0]" is a Map, which JSON cannot hold.`
- A key whose value is `undefined` stays as it is. The keys that you do not change keep their stored
  text, numbers too.
- The updates of one secret run one at a time on one machine, also from parallel workers. Two machines
  that update the same secret at the same time can still lose one of the merges, such as two CI jobs.
- It then refreshes `AWS_SECRETS_JSON`, the memory and the keys of `process.env` in this worker. A
  variable that you set yourself stays as it is, unless `override: true`. A key that this package set
  earlier is refreshed, also in a worker, where the runner set it.
- The other workers keep the values that they started with. The next run reads the new values. In UI
  mode, watch mode and the VS Code extension, the next session does: see
  [Where to put the register](#where-to-put-the-register).
- When the options name another secret than the loaded one, it updates that secret and its local copy
  only: `process.env` and `getSecrets()` keep the loaded secret. A name and a full ARN name the same
  secret when AWS gave that ARN for the name, so an update by the full ARN of the loaded secret
  refreshes them too. A secret of the same name in another AWS account is another secret.

## Work offline with a local copy

By default no file holds the secret. With `localDir`, the first run writes the secret to a JSON file,
and the next runs read the file and make no AWS call:

```js
// aws-secrets.config.js
module.exports = {
  secretName: 'my-team/e2e',
  region: 'eu-west-1',
  profile: 'my-sso-profile',
  localDir: '.secrets'
}
```

It helps when your AWS login does not last for the whole test session, such as an assume-role chain
limited to one hour, and to work offline.

- The file is `<localDir>/<secret name>.json`: `my-team/e2e` gives `.secrets/my-team/e2e.json`. A full
  ARN gives the file of the name in it, with the random suffix: `.secrets/my-team/e2e-AbCdEf.json`.
- A name gives one file for every region and every account, and so does an ARN without the random
  suffix. To load one name in two regions or two accounts, give each its own `localDir`, or load them
  by full ARN.
- The file holds the secret in clear text, readable by your user only: mode `0600`, and `0700` for a
  folder that the package creates. A folder that exists keeps its mode.
- The local copy wins over AWS. Delete the file to read AWS again. `updateSecret` rewrites the copies
  of the secret: see [Update a secret](#update-a-secret).
- Add the folder to `.gitignore`, or use an absolute path outside the repository.

## Running on CI

On CI there is no SSO session. Give the job AWS credentials, for example an OIDC role through
[aws-actions/configure-aws-credentials](https://github.com/aws-actions/configure-aws-credentials),
which sets the `AWS_*` variables. Then choose the `unset` strategy for that run:

```bash
AWS_SSO_STRATEGY=unset npx playwright test
```

`multi`, the default, works too: it tries the profiles first and then the credentials of the
environment, so it prints more lines. Each run reads the secret again, as on your machine.

## Load the secret from your own code

```js
const { loadSecretsSync, loadSecrets, getSecrets, updateSecret } = require('playwright-aws-secrets-manager')
```

The main entry does not load `@playwright/test`, so a config file can load it without side effects.

- `loadSecretsSync(options?)` is what the register calls. It loads the secret in a child process, waits
  for it, fills `process.env` and returns the secret. It reuses the secret that this process or a parent
  process loaded for the same name and region, or the same full ARN. A reuse still applies the
  `override` and `allowUnsafeKeys` of its own call to the keys that the first load skipped: it places
  the ones that they let in, with no second warning. It leaves every other key as the process has it,
  so a value that your global setup gives after the load reaches every worker. It cannot take a
  `logger`, because a function cannot reach the child process: set the logger in the configuration
  file.
- `loadSecrets(options?)` is the async form, for your own global setup. It always loads the secret.
- `getSecrets()` and `updateSecret(values, options?)` are described above.

For example, a config in a subfolder that you run from anywhere:

```ts
// tests/playwright/playwright.config.ts
import { loadSecretsSync } from 'playwright-aws-secrets-manager'
import { defineConfig } from '@playwright/test'

loadSecretsSync({ baseDir: __dirname }) // in an ES module: import.meta.dirname

export default defineConfig({
  use: { baseURL: process.env.BASE_URL }
})
```

Or your own global setup:

```js
// global-setup.js
const { loadSecrets } = require('playwright-aws-secrets-manager')

module.exports = async () => {
  await loadSecrets({ localDir: '.secrets', silent: true })
}
```

The types are in
[`index.d.ts`](https://github.com/alecmestroni/cypress-aws-secrets-manager/blob/main/packages/playwright/index.d.ts).

## What you see

The package writes its lines to stderr, never to stdout, so `--reporter=json` keeps stdout to itself. A
load:

```text
AWS SSO strategy: "profile"

1st attempt: Trying to retrieve secrets using profile: "my-sso-profile"

√ AWS SDK credentials are set up correctly!

Extracting secret from: "AWS Secrets Manager"

secrets: {
 "username": "*****",
 "password": "*****"
}

√ Secret loaded correctly from: < my-team/e2e >
```

With `silent: true` or `ENV_LOG_MODE=silent`, only the status line stays:

```text
√ Secret loaded correctly from: < my-team/e2e >
```

The workers print nothing: they reuse the secret of the runner, and make no AWS call.

**Keys that stay out of `process.env`.** One warning for each kind, with the key names only:

```text
playwright-aws-secrets-manager: Skipped 1 secret key(s) that make programs run code: "NODE_OPTIONS". getSecrets() still returns them. To put one in process.env, list it in allowUnsafeKeys.
playwright-aws-secrets-manager: Skipped 1 secret key(s) not put in process.env: "BASE_URL". A variable of the same name holds another value. getSecrets() still returns them. Use override: true to replace those variables.
playwright-aws-secrets-manager: Skipped 1 secret key(s) not put in process.env: "AWS_SECRETS_JSON". Their name or value cannot go in process.env, or the name is reserved. getSecrets() still returns them.
```

**The AWS SSO session has ended.** The run stops. The error gives the command to copy, then the details
of the AWS SDK:

```text
⚠️  The AWS SSO session has ended
ERROR: The AWS SSO session of profile "my-sso-profile" has ended. Log in again with this command, then start the run again:
  aws sso login --profile my-sso-profile
```

**No strategy works.** With `multi`, the error gives the reason of each attempt:

```text
⚠️  Incorrect plugin configuration!
ERROR: All login attempts have been exhausted. Unable to log in using any supported credential strategy.
profile: CredentialsProviderError: Profile my-sso-profile was not found.
default: CredentialsProviderError: Profile default was not found.
unset: CredentialsProviderError: Could not load credentials from any providers
credentials: The 'credentials' strategy needs the 'pathToCredentials' option
```

**A login works, but the secret does not come.** With `multi`, the error names the strategy whose login
worked, the secret, the region and the AWS error: `ResourceNotFoundException` for a wrong name,
`AccessDeniedException` for a role that cannot read the secret, or a network error such as `ENOTFOUND`
for a region where Secrets Manager cannot be reached. When another attempt finds an AWS SSO session
that has ended, the error also gives its login command.

## Security notes

- The package never prints a secret value: not in the logs, not in an error message.
- The child process sends the secret back on a private pipe, never on stdout or stderr.
- `AWS_SECRETS_JSON` holds every value, and every child process inherits it. Do not print
  `process.env`, and do not upload it with a trace or a report.
- The local copy holds the secret in clear text: keep it out of Git.
- Keep credentials files outside the repository. Prefer AWS SSO profiles.
- The package skips the variable names that it knows run code, but other programs read other names.
  Who can write the secret can set a variable in every process that loads it: give that access only to
  people you trust.

## Changes

The [changelog](https://github.com/alecmestroni/cypress-aws-secrets-manager/blob/main/CHANGELOG.md)
lists the changes of each version.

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
