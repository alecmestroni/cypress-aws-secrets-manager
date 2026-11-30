# mocha-aws-secrets-manager

Load one AWS Secrets Manager secret into `process.env` before Mocha loads your test files.
The secret is a JSON object of key/value pairs. Each run fetches it again. No file on disk holds it, unless you set
`localDir` for a local copy.

## Install

```bash
npm install --save-dev mocha-aws-secrets-manager
```

Mocha 10 or later and Node 22 or later. The AWS SDK that the core uses needs Node 22 from January 2027.
Before the 1.0.0 release, the end-to-end test passed on Mocha 10.0.0, 11.8.0 and 12. Mocha 12 itself
needs Node 22.12 or later.

## Log in

The package uses your AWS login, and never logs you in. With AWS SSO, log in once:

```bash
aws sso login --profile my-sso-profile
```

The login lasts as long as your AWS administrator set, 8 hours by default. Every run on the machine
uses it: Mocha, Playwright, Cypress and the AWS CLI. When it ends, the run stops with the command to copy.
See [How long a login lasts](https://github.com/alecmestroni/cypress-aws-secrets-manager/tree/main/packages/core#how-long-a-login-lasts), and the
[login script](https://github.com/alecmestroni/cypress-aws-secrets-manager/tree/main/packages/core#login-scripts) that logs in only when the session has ended.

## One line

Put this line at the top of `.mocharc.js`:

```js
require('mocha-aws-secrets-manager/register')
require('dotenv').config() // optional, and after the register

module.exports = {
  // your options
}
```

The register loads the secret synchronously. The next line of `.mocharc.js`, every `--require` module and
every test file can read `process.env.MY_KEY`, also at the top level of a file or in a `describe` body.

Without a JavaScript config file, put the register first in the `require` list of `.mocharc.yml` or
`.mocharc.json`, or use the command line:

```bash
mocha --require mocha-aws-secrets-manager/register
```

### Why at the top, and before dotenv

- In serial mode, the default, Mocha loads every test file before it runs a global setup. A secret that a
  global setup loads comes too late for a file that reads `process.env` when it loads.
- dotenv never replaces a variable that exists. With the register first, a stale value in an old `.env`
  file cannot hide the fresh secret, and dotenv still loads the other keys of `.env`.

## Configuration file

Create one of these files in the folder where you run Mocha, or in a parent folder up to the repository
root (outside a repository, up to the nearest folder with `package.json`): `aws-secrets.config.js`, `aws-secrets.config.cjs`, `aws-secrets.config.mjs`, `aws-secrets.config.json`.
The nearest folder wins. In one folder, the first file in that order wins.

```js
module.exports = {
  secretName: 'my-project/test', // name or full ARN, required
  region: 'eu-west-1', // required
  strategy: 'multi', // profile | default | unset | credentials | multi
  profile: 'my-sso-profile',
  pathToCredentials: 'aws-credentials.json',
  kmsKeyId: undefined,
  localDir: '.secrets', // local copy folder
  silent: false, // hide the progress lines
  override: false, // replace variables that already exist
  allowUnsafeKeys: [], // see "What the register does"
}
```

A `.js`, `.cjs` or `.mjs` file may export a function, sync or async, that returns the options.
A relative `localDir` or `pathToCredentials` starts from the folder of the file.
The strategies are the ones of `cypress-aws-secrets-manager`:

| Strategy | Login |
| --- | --- |
| `profile` | the AWS SSO profile in `profile` |
| `default` | the profile named `default` |
| `unset` | the AWS SDK default credential chain |
| `credentials` | a JSON file with `accessKeyId`, `secretAccessKey` and optional `sessionToken` |
| `multi` | tries the four above in that order (default) |

## Environment overrides and precedence

From the lowest to the highest priority:

1. the configuration file
2. the options passed in code, to `loadSecretsSync(options)` or `loadSecrets(options)`
3. the environment variables, so CI can change a value on the command line

| Variable | Option |
| --- | --- |
| `AWS_SECRETS_NAME` | `secretName` |
| `AWS_SECRETS_REGION` | `region` |
| `AWS_SECRETS_PROFILE` | `profile` |
| `AWS_SSO_STRATEGY` | `strategy` |
| `AWS_SECRETS_LOCAL_DIR` | `localDir` |
| `ENV_LOG_MODE=silent` | `silent: true` |

`secretName` and `region` are required, and a blank string counts as missing. A missing key, or an unknown strategy, stops the run
with an error that names the key and the places to set it.

## What the register does

- Each key goes into `process.env` as text. A number or a boolean gives its text (`8443`, `true`), an
  object or an array its JSON. A `null` value stays out. `getSecrets()` keeps the original types.
- A variable that already holds another value is never overwritten, unless `override: true`.
  One warning lists the skipped keys by name. It never prints a value.
- A key that is not a valid variable name is skipped too: an empty name, or one with `=` or a NUL character.
  The same warning lists it by name.
- A key that makes programs run code is skipped, in any case: `NODE_OPTIONS`, `BASH_ENV`, `PATH`, `LD_PRELOAD`,
  `GIT_SSH_COMMAND`, every `NPM_CONFIG_*`, `BASH_FUNC_*`, `GIT_CONFIG*` and `DYLD_*` name, and the others that
  the core [lists](https://github.com/alecmestroni/cypress-aws-secrets-manager/tree/main/packages/core#for-wrapper-authors). Each child process would run what its value says.
  A second warning lists these keys by name, and `getSecrets()` still returns them. To put one in `process.env`
  all the same, list it: `allowUnsafeKeys: ['NODE_OPTIONS']`.
- The core writes its progress lines and its status line to stderr, never to stdout, so a JSON reporter keeps stdout
  to itself. `silent: true` keeps the status line only. This package prints only the warnings above.
- The whole secret goes into one variable, `AWS_SECRETS_JSON`, and its region and name into
  `AWS_SECRETS_SOURCE`. `getSecrets()` reads the first in another process.
  On Linux one variable holds about 128 KB. A larger secret breaks `--parallel`, because the workers cannot start with it.

## Parallel mode and child processes

With `mocha --parallel`, the register loads the secret in the main process, before Mocha starts any worker.
Each worker starts with a copy of the main `process.env`. Mocha requires the register again in each worker,
and there it reuses the secret it inherited: no worker calls AWS.

With `node-option` in the config, Mocha runs the tests in a second Node process. That process inherits
the secret in the same way.

## getSecrets()

```js
const { getSecrets } = require('mocha-aws-secrets-manager')

it('calls the API', async function () {
  const { apiKey, limits } = getSecrets()
})
```

It returns the parsed secret, from memory in the process that loaded it, else from `AWS_SECRETS_JSON`.
It throws when the register did not run.

## Programmatic use

```js
const { loadSecretsSync } = require('mocha-aws-secrets-manager')

loadSecretsSync({ baseDir: __dirname, override: true })
```

`loadSecretsSync(options)` is what the register calls. It loads the secret in a child process and waits for
it. It reuses the secret that this process or a parent process loaded for the same name and region, so a
second call makes no AWS call. It cannot take a `logger`, because a function cannot reach the child
process: set the logger in `aws-secrets.config.js`.

`loadSecrets(options)` is the async form, for your own global setup or root hook. It always loads the
secret, and a file that reads `process.env` when it loads does not see it.

## updateSecret()

```js
const { updateSecret } = require('mocha-aws-secrets-manager')

await updateSecret({ token: 'new-token' }) // options are optional: the configuration is resolved the same way
```

It merges the values into the stored secret and into the local copy.
Then it refreshes `AWS_SECRETS_JSON`, the memory and the keys of `process.env` in this process.
When the options name another secret than the one this process loaded, it updates that secret and its local copy
only: `process.env` and `getSecrets()` keep the loaded secret.
A variable you set yourself stays untouched, unless `override: true`. A key this package set earlier is refreshed,
also in a parallel worker, where the main process set it.
Other processes keep their old copy.

## Security notes

- The local copy folder holds the secrets as plain text. Add it to `.gitignore`:
  ```
  .secrets/
  ```
- The package never prints a secret value: not in logs, not in error messages.
  Keep it that way in your own tests.
- The child process sends the secret back on a private pipe, never on stdout or stderr.
- `AWS_SECRETS_JSON` and every key are visible to every child process of the test run.
- Do not commit `aws-credentials.json`.
- The package skips the variable names that it knows run code, but other programs read other names. Who can
  write the secret can set a variable in every process that loads it: give that access only to people you trust.

## License

MIT
