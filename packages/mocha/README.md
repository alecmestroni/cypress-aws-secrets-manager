# mocha-aws-secrets-manager

Load one AWS Secrets Manager secret into `process.env` before your Mocha tests run.
The secret is a JSON object of key/value pairs.

## Install

```bash
npm install --save-dev mocha-aws-secrets-manager
```

Mocha 10 or later and Node 20 or later. The AWS SDK that the core uses needs Node 20.

## Zero code

Add one line to `.mocharc.js`:

```js
module.exports = { require: ['mocha-aws-secrets-manager/register'] }
```

Or use the command line:

```bash
mocha --require mocha-aws-secrets-manager/register
```

The register file is a Mocha global fixture. It loads the secrets once, before any test.

## Configuration file

Create one of these files in the project root. The first one found wins:
`aws-secrets.config.js`, `aws-secrets.config.cjs`, `aws-secrets.config.mjs`, `aws-secrets.config.json`.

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
}
```

A `.js`, `.cjs` or `.mjs` file may export a function, sync or async, that returns the options.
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
2. the options passed in code, to `loadSecrets(options)`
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

## What the setup does

- Each key with a string value goes into `process.env`.
- A variable that already exists is never overwritten, unless `override: true`.
  One warning lists the skipped keys by name. It never prints a value.
- A key that is not a valid variable name is skipped too: an empty name, or one with `=` or a NUL character.
  The same warning lists it by name.
- Non-string values do not go into `process.env` one by one.
- The core prints one summary line when it loads the secret. This package prints only the warning above.
- The whole secret goes into one variable, `AWS_SECRETS_JSON`. `getSecrets()` reads it in another process.
  On Linux one variable holds about 128 KB. A larger secret breaks `--parallel`, because the workers cannot start with it.

## Parallel mode

With `mocha --parallel`, the global fixture runs once, in the main process, before Mocha starts any worker.
Each worker starts with a copy of the main `process.env`, so it sees every string key and `AWS_SECRETS_JSON`.
In a worker, `getSecrets()` returns all values, also the non-string ones.

## getSecrets()

```js
const { getSecrets } = require('mocha-aws-secrets-manager')

it('calls the API', async function () {
  const { apiKey, limits } = getSecrets()
})
```

It returns the parsed secret, from memory in the process that loaded it, else from `AWS_SECRETS_JSON`.
It throws when the setup did not run.

## Programmatic use

For a custom global setup or a root hook:

```js
const { loadSecrets } = require('mocha-aws-secrets-manager')

exports.mochaGlobalSetup = async function () {
  await loadSecrets({ secretName: 'my-project/test', region: 'eu-west-1', override: true })
}
```

## updateSecret()

```js
const { updateSecret } = require('mocha-aws-secrets-manager')

await updateSecret({ token: 'new-token' }) // options are optional: the configuration is resolved the same way
```

It merges the values into the stored secret and into the local copy.
Then it refreshes `AWS_SECRETS_JSON`, the memory and the string keys of `process.env` in this process.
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
- `AWS_SECRETS_JSON` and every string key are visible to every child process of the test run.
- Do not commit `aws-credentials.json`.

## License

MIT
