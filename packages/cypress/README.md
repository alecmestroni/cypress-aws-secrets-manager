# Handle AWS Secrets easily with Cypress

Load your test secrets from AWS Secrets Manager into Cypress. Log in to AWS once a day, then run
Cypress as usual: each run reads the latest version of the secret. No file on disk holds the secrets,
and nobody needs to see them.

<h3 align="center">
  <a href="https://www.npmjs.com/package/cypress-aws-secrets-manager">
    <img src="https://img.shields.io/npm/v/cypress-aws-secrets-manager" align="center" />
  </a>
  <a href="https://www.npmjs.com/package/cypress-aws-secrets-manager">
    <img src="https://img.shields.io/npm/dm/cypress-aws-secrets-manager"  align="center" />
  </a>
  <a href="https://paypal.me/AlecMestroni?country.x=IT&locale.x=it_IT">
    <img src="https://raw.githubusercontent.com/alecmestroni/cypress-xray-junit-reporter/main/img/badge.svg" align="center" />
  </a>
</h3>

The same secret also works with [Mocha](https://www.npmjs.com/package/mocha-aws-secrets-manager) and
[Playwright](https://www.npmjs.com/package/playwright-aws-secrets-manager). Every package uses the same
engine, [`aws-secrets-manager-core`](https://www.npmjs.com/package/aws-secrets-manager-core).

## Table of Contents

- [How it works](#how-it-works)
- [Upgrading to version 3](#upgrading-to-version-3)
- [Installation](#installation)
- [Quick start](#quick-start)
- [Read the secrets in your tests](#read-the-secrets-in-your-tests)
- [Configuration](#configuration)
  - [The settings](#the-settings)
  - [Where to put them](#where-to-put-them)
  - [Login strategies](#login-strategies)
  - [Credentials file](#credentials-file)
- [Log in to AWS](#log-in-to-aws)
- [Update a secret](#update-a-secret)
- [Work offline with a local copy](#work-offline-with-a-local-copy)
- [Running on CI](#running-on-ci)
- [What you see](#what-you-see)
- [Security notes](#security-notes)

## How it works

1. You log in to AWS once a day: `aws sso login --profile my-sso-profile`. The session stays on your
   machine, and every terminal uses it.
2. You run Cypress as usual. In `setupNodeEvents`, before the first test, the plugin reads the latest
   version of the secret and merges each key into `config.env`.
3. Your tests read the values with `cy.env()`. The values stay in the Node process of Cypress until a
   test asks for them, and the logs print the key names only. On Cypress 15.x, this needs
   `allowCypressEnv: false`: see [Read the secrets in your tests](#read-the-secrets-in-your-tests).

## Upgrading to version 3

The upgrade takes three steps:

1. Use Node 22 or later.
2. Update the plugin: `npm install --save-dev cypress-aws-secrets-manager@3`.
3. If you use the login scripts, replace your `aws_authenticate.sh`. Under bash, a copy made up to 2.3.4
   stops and prints the migration steps. Under dash, the `sh` of Debian, Ubuntu and WSL, the old SSO
   copy runs your command without a login: see MIGRATION.md.

Your `cypress.config.js`, `getSecretFromAWS`, the `updateSecret` task and every setting stay the same,
unless your config sets both config names: then `AWS_SECRET_MANAGER_CONFIG` wins, where 2.3.4 used
`awsSecretsManagerConfig`.
The TypeScript types are stricter, and the package also exports `updateSecret`, to call in Node.
[MIGRATION.md](https://github.com/alecmestroni/cypress-aws-secrets-manager/blob/main/MIGRATION.md) gives
the steps and every change that you can see, and the
[changelog](https://github.com/alecmestroni/cypress-aws-secrets-manager/blob/main/CHANGELOG.md) lists the
fixes.

## Installation

```bash
npm install --save-dev cypress-aws-secrets-manager
```

You need:

- Node 22 or later.
- AWS credentials: an AWS SSO profile, which `aws configure sso` of the
  [AWS CLI v2](https://docs.aws.amazon.com/cli/latest/userguide/getting-started-install.html) creates,
  or one of the other [login strategies](#login-strategies).
- A secret of the "key/value" type: a JSON object of key/value pairs. The plugin refuses a plaintext or
  binary secret, and never prints its value.

### Cypress compatibility

The plugin runs in Node, in `setupNodeEvents`, so the same version works with every Cypress release,
Cypress 16 included. Only the way your tests read the secrets depends on your Cypress version:

| Cypress | Read the secrets with |
| --- | --- |
| 15.10.0 or later | `cy.env()`: recommended, and the only way in Cypress 16 |
| before 15.10.0 | `Cypress.env()`: deprecated in 15.10.0, removed in Cypress 16 |

CI tests the plugin on Cypress 15.10.0, the first release with `cy.env()`, on 15.21.2 and on the latest
release. Before the 3.0.0 release, the end-to-end test also passed on Cypress 16.4.0. Before the 3.0.0
and 3.0.1 releases, the plugin also loaded the secret on Cypress 13.17.0 and 14.5.4, with a spec that
reads it through `Cypress.env()`.

## Quick start

**1. Configure the plugin** in `cypress.config.js`:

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
    AWS_SECRET_MANAGER_CONFIG: {
      secretName: 'my-team/e2e', // the name or the full ARN
      region: 'eu-west-1',
      profile: 'my-sso-profile'
    }
  }
})
```

`getSecretFromAWS` merges the secret into `config.env`. The next line registers the
[`updateSecret`](#update-a-secret) task.

**2. Log in to AWS:**

```bash
aws sso login --profile my-sso-profile
```

**3. Run Cypress** as usual: `npx cypress run` or `npx cypress open`.

## Read the secrets in your tests

Read the values with the asynchronous [`cy.env()`](https://docs.cypress.io/api/commands/env) command,
from Cypress 15.10.0. The Command Log shows the key names only. The values stay in the Node process
until a test asks for them: on Cypress 16 always, on Cypress 15.x only with `allowCypressEnv: false`.
Without it, `Cypress.env()` still gives every value to the browser.

```js
// spec.cy.js
cy.env(['username', 'password']).then(({ username, password }) => {
  cy.get('#username').type(username)
  cy.get('#password').type(password, { log: false })
})
```

`Cypress.env()` is deprecated since Cypress 15.10.0, and Cypress 16 removed it. Change your tests like
this:

```js
// Before: synchronous, and the secret reaches the browser
const token = Cypress.env('mySecret')

// After: Cypress 15.10.0 and later, asynchronous, and the secret stays in Node
cy.env(['mySecret']).then(({ mySecret }) => {
  // use the secret here
})
```

- Do not copy the secrets into the `expose` configuration: `Cypress.expose()` is for values that are
  not secret, and it sends them to the browser.
- Keep the [settings](#the-settings) of the plugin in `env`: the plugin reads them there.
- On Cypress 15.10.0 to 15.x, `allowCypressEnv: false` in your Cypress configuration makes sure that no
  test still reads the secrets with `Cypress.env()`. Cypress 16 has no such option, because it has no
  `Cypress.env()`.
- Before Cypress 15.10.0, `cy.env()` does not exist: keep `Cypress.env('mySecret')`.

The Cypress [migration guide](https://on.cypress.io/cypress-env-migration) explains why.

## Configuration

### The settings

The plugin reads four settings from `config.env`:

| Setting | Required | Default | Meaning |
| --- | --- | --- | --- |
| `AWS_SECRET_MANAGER_CONFIG` | Yes | | The secret and how to reach it: see the next table. Without it, the plugin prints a warning and Cypress runs without secrets. |
| `AWS_SSO_STRATEGY` | No | `multi` | How to get AWS credentials. See [Login strategies](#login-strategies). |
| `AWS_SECRETS_LOCAL_DIR` | No | | The folder of the local copy. See [Work offline with a local copy](#work-offline-with-a-local-copy). On the command line, Cypress turns a value that reads as a number into a number, and `true`, `false`, `NaN` and `Infinity` into other types: `--env AWS_SECRETS_LOCAL_DIR=1e3` gives the folder `1000`. `false`, `NaN` and `Infinity` turn the local copy off, and `true` stops with an error. Give a name that does not read as a number, such as `secrets-2024`. |
| `ENV_LOG_MODE` | No | | `silent` hides the progress lines. The status line, the warnings and the errors still print. |

`AWS_SECRET_MANAGER_CONFIG` holds:

| Key | Required | Meaning |
| --- | --- | --- |
| `secretName` | Yes | The secret name, or its full ARN. |
| `region` | Yes | The AWS region of the secret, such as `eu-west-1`. A text that is no region name, such as `EU-WEST-1`, stops before any AWS call. With an ARN, the plugin calls the region of the ARN. |
| `profile` | No | The AWS SSO profile of the `profile` strategy. |
| `pathToCredentials` | No | The file of the `credentials` strategy. See [Credentials file](#credentials-file). |
| `kmsKeyId` | No | The KMS key that `updateSecret` sends with the new value. Needed for a secret of another AWS account. |

- `false` counts as not set, as in 2.x: `AWS_SECRETS_LOCAL_DIR: false` turns the local copy off, and
  `kmsKeyId: false` sends no KMS key. `AWS_SSO_STRATEGY: false` runs the default strategy, `multi`, so
  `AWS_SSO_STRATEGY: isCI && 'unset'` works.
- A relative path, in `AWS_SECRETS_LOCAL_DIR` or `pathToCredentials`, starts from the folder that you
  pass to `getSecretFromAWS`: the folder of `cypress.config.js` in the quick start.
- The old name `awsSecretsManagerConfig` still works. When both names are set,
  `AWS_SECRET_MANAGER_CONFIG` wins, so a value on the command line wins over the old name in the
  configuration file.
- `AWS_SECRET_MANAGER_CONFIG` is an object. `--env AWS_SECRET_MANAGER_CONFIG=my-team/e2e` gives text,
  and Cypress stops with a clear error: pass JSON, such as
  `--env 'AWS_SECRET_MANAGER_CONFIG={"secretName":"my-team/e2e","region":"eu-west-1"}'`.
- The plugin reads its settings from `config.env` only. It does not read `aws-secrets.config.js`, the
  file of the Mocha and Playwright packages.

### Where to put them

**In `cypress.config.js`**, under `env`, as in the [quick start](#quick-start).

**In an environment file**, with the [cypress-env](https://www.npmjs.com/package/cypress-env) plugin.
Load `cypress-env` before this plugin:

```js
// cypress.config.js
async setupNodeEvents(on, config) {
  const { setCypressEnv } = require('cypress-env')
  config = await setCypressEnv(config, __dirname)
  const { getSecretFromAWS } = require('cypress-aws-secrets-manager')
  config.env = await getSecretFromAWS(config.env, __dirname)
  require('cypress-aws-secrets-manager/tasks')(on, config)
  return config
}
```

Your `environment.json` then holds the settings:

```json
{
  "baseUrl": "https://example.com",
  "env": {
    "AWS_SSO_STRATEGY": "profile",
    "AWS_SECRET_MANAGER_CONFIG": {
      "secretName": "my-team/e2e",
      "region": "eu-west-1",
      "profile": "my-sso-profile"
    }
  }
}
```

**On the command line**, to change a setting for one run. A value on the command line wins over the
configuration:

```bash
npx cypress run --env AWS_SSO_STRATEGY=unset,AWS_SECRETS_LOCAL_DIR=.secrets
```

### Login strategies

`AWS_SSO_STRATEGY` chooses where the AWS credentials come from:

| Strategy | Where the credentials come from |
| --- | --- |
| `profile` | The AWS SSO profile in `profile`. |
| `default` | The AWS SSO profile named `default`. |
| `unset` | The default credential chain of the AWS SDK: the profile in `AWS_PROFILE` when it is set, else the `AWS_ACCESS_KEY_ID`, `AWS_SECRET_ACCESS_KEY` and `AWS_SESSION_TOKEN` variables, then the shared AWS files, then a container or instance role. It reads every profile type. Use it on CI. |
| `credentials` | The file in `pathToCredentials`. |
| `multi` (default) | Tries `profile`, `default`, `unset`, then `credentials`, and stops at the first that works. When all fail, the error gives the reason of each one. |

- `profile` and `default` read AWS SSO profiles only, as in 2.x. For a profile with keys, a role or a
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
- The plugin reads the file again at each run, so it sees changed credentials.
- Keep the file outside your repository.

## Log in to AWS

The plugin never logs you in. It uses the login that the AWS CLI keeps.

### Once a day with AWS SSO

```bash
aws configure sso                          # one time: creates the profile
aws sso login --profile my-sso-profile     # once a day
```

- The session lasts as long as your AWS administrator set: 8 hours by default.
- The AWS CLI keeps it in `~/.aws/sso/cache`, so one login serves every terminal and every runner on
  the machine: Cypress, Mocha, Playwright and the AWS CLI.
- When the session ends, the run stops. The first line of the error says so and gives the command to
  copy: `aws sso login --profile my-sso-profile`.

### Or let a script log you in

`aws-secrets-manager-core`, which this plugin installs, ships two login scripts. Each one logs you in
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
3. Start Cypress through it:

   ```json
   {
     "scripts": {
       "cy:open": "bash aws_authenticate.sh test \"npx cypress open\"",
       "cy:run": "bash aws_authenticate.sh test \"npx cypress run\""
     }
   }
   ```

The first argument names the environment: `test` picks `AWS_PROFILE_TEST` and `ACCOUNT_ID_TEST`. Use
letters, digits and `_` only. The second argument is the command, as one argument. The script splits it
on spaces and runs the words without a shell: quotes inside the command, `&&` and `VAR=value` do not
work, and a `*` expands to the names of the files in the current folder: a `--spec` pattern then runs
fewer specs, without an error. Put such a command in an npm script, and pass `"npm run <script>"`.

- Your copy holds only your settings. It runs the login script of the installed package, so
  `npm update` brings its fixes. Nothing is downloaded at run time.
- Read the scripts before the first run, because they run with your AWS credentials.
- `sh aws_authenticate.sh` works too: the copy starts again with bash.
- On Windows, keep LF line ends with this line in your `.gitattributes`: `*.sh text eol=lf`.

The [core README](https://github.com/alecmestroni/cypress-aws-secrets-manager/tree/main/packages/core#login-scripts)
gives all the details: the assume-role settings, the tools that the scripts install, and WSL.

## Update a secret

```js
// spec.cy.js
cy.task('updateSecret', { apiKey: 'new-value' }, { log: false })
```

- Pass `{ log: false }`, or the Command Log, the screenshots and the videos show the new values. Do not
  log the response either: its ARN holds the AWS account ID.
- The task merges the values into the stored secret, and returns the response of AWS. It adds a new
  key, or changes the value of a key that exists. The keys that you do not change keep their stored
  text, numbers too. A key replaces the stored key as a whole: to change one key inside a stored
  object, pass the whole object.
- Cypress turns the values of a task into JSON in the browser, before the task gets them: `NaN` and
  `Infinity` arrive as `null`, and a `Map` or a `Set` as `{}`, and the task stores what arrives. Pass
  texts, numbers, `true`, `false`, `null`, lists and plain objects. The `updateSecret` function in Node
  gets the values as they are, so it stops on such a value, before any AWS call.
- The updates of one secret run one at a time on one machine. Two machines that update the same secret
  at the same time can still lose one of the merges, such as two CI jobs.
- With `AWS_SECRETS_LOCAL_DIR`, it also rewrites the local copy, so the next run does not load the old
  values. It rewrites the other copy of the same secret too: the copy of the full ARN after an update
  by name, and the copy of the name after an update by full ARN, when AWS gave that ARN for the name.
  When AWS does not tell, that copy stays, and a warning names it. A copy that cannot be written is
  deleted, with a warning, so the next run reads AWS.
- The running Cypress session keeps the values that it loaded. The next run reads the new ones.
- The task needs `require('cypress-aws-secrets-manager/tasks')(on, config)` in `setupNodeEvents`,
  after `getSecretFromAWS`, as in the [quick start](#quick-start). In an ES module config, import
  `cypress-aws-secrets-manager/tasks.js`, with the extension: Node, and TypeScript with
  `"moduleResolution": "nodenext"`, need it, because the package has no `exports` map.
- The task resolves its paths, such as the local copy folder and `pathToCredentials`, from the folder
  of the config file: the `__dirname` that the quick start passes to `getSecretFromAWS`. If you pass
  another folder to `getSecretFromAWS`, pass the same one to the task:
  `require('cypress-aws-secrets-manager/tasks')(on, config, folder)`.

The same function works in Node, outside a task:

```js
const { updateSecret } = require('cypress-aws-secrets-manager')

await updateSecret(config.env, { apiKey: 'new-value' }, __dirname)
```

## Work offline with a local copy

By default no file holds the secret. With `AWS_SECRETS_LOCAL_DIR`, the first run writes the secret to a
JSON file, and the next runs read the file and make no AWS call:

```js
env: {
  AWS_SECRETS_LOCAL_DIR: '.secrets',
  AWS_SECRET_MANAGER_CONFIG: { secretName: 'my-team/e2e', region: 'eu-west-1', profile: 'my-sso-profile' }
}
```

It helps when your AWS login does not last for the whole test session. An assume-role chain lasts one
hour at most, and `cypress open` loads the configuration again at each restart.

- The file is `<folder>/<secret name>.json`: `my-team/e2e` gives `.secrets/my-team/e2e.json`. A full
  ARN gives the file of the name in it, with the random suffix: `.secrets/my-team/e2e-AbCdEf.json`.
- A name gives one file for every region and every account, and so does an ARN without the random
  suffix. To load one name in two regions or two accounts, give each its own folder, or load them by
  full ARN.
- The file holds the secret in clear text, readable by your user only: mode `0600`, and `0700` for a
  folder that the plugin creates. A folder that exists keeps its mode.
- The local copy wins over AWS. Delete the file to read AWS again. `updateSecret` rewrites the copies
  of the secret: see [Update a secret](#update-a-secret).
- Add the folder to `.gitignore`, or use an absolute path outside the repository.

## Running on CI

On CI there is no SSO session. Give the job AWS credentials, for example an OIDC role through
[aws-actions/configure-aws-credentials](https://github.com/aws-actions/configure-aws-credentials),
which sets the `AWS_*` variables. Then choose the `unset` strategy for that run:

```bash
npx cypress run --env AWS_SSO_STRATEGY=unset
```

`multi`, the default, works too: it tries the profiles first and then the credentials of the
environment, so it prints more lines. Each run reads the secret again, as on your machine.

## What you see

As in 2.x, the plugin writes its progress and status lines to stdout, and the warnings and errors to
stderr. A load:

```text
====================================================================================================

Starting plugin: cypress-aws-secrets-manager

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

With `ENV_LOG_MODE: 'silent'`, only the status line stays:

```text
====================================================================================================

Starting plugin: cypress-aws-secrets-manager

√ Secret loaded correctly from: < my-team/e2e >
```

**The AWS SSO session has ended.** The run stops. The error gives the command to copy, then the details
of the AWS SDK:

```text
⚠️  The AWS SSO session has ended
ERROR: The AWS SSO session of profile "my-sso-profile" has ended. Log in again with this command, then start the run again:
  aws sso login --profile my-sso-profile
```

**No `AWS_SECRET_MANAGER_CONFIG`.** Cypress runs without secrets:

```text
⚠️  Missing AWS_SECRET_MANAGER_CONFIG in env variables. Continuing without secrets!
```

**`secretName` or `region` is missing.** Cypress stops:

```text
ConfigurationError!
The object MUST contain these mandatory properties: secretName,region

Passed keys: ["profile"]

Missing: [
 "secretName",
 "region"
]

⚠️  Incorrect plugin configuration!
ERROR: The object MUST contain these mandatory properties: secretName,region
```

**No strategy works.** With `multi`, the error gives the reason of each attempt. Here the machine has no
AWS profile and no AWS credentials:

```text
AWS SSO strategy: "multi"

1st attempt: Trying to retrieve secrets using profile: "my-sso-profile"
1st attempt FAILED with ERROR: Profile my-sso-profile was not found.

2nd attempt: Trying to retrieve secrets using profile: "default"
2nd attempt FAILED with ERROR: Profile default was not found.

3rd attempt: Trying to retrieve secrets using AWS credentials from environment variables
3rd attempt FAILED with ERROR: Could not load credentials from any providers

4th attempt: Trying to retrieve secrets using AWS credentials passed by user
4th attempt FAILED with ERROR: The 'credentials' strategy needs the 'pathToCredentials' option

⚠️  Incorrect plugin configuration!
ERROR: All login attempts have been exhausted. Unable to log in using any supported credential strategy.
profile: CredentialsProviderError: Profile my-sso-profile was not found.
default: CredentialsProviderError: Profile default was not found.
unset: CredentialsProviderError: Could not load credentials from any providers
credentials: The 'credentials' strategy needs the 'pathToCredentials' option
```

Cypress then stops with `Uncaught error loading secrets: All login attempts have been exhausted...`.
When no login works and one of the attempts finds an AWS SSO session that has ended, the error says so
instead, as above.

**A login works, but the secret does not come.** With `multi`, the error names the strategy whose login
worked, the secret, the region and the AWS error: `ResourceNotFoundException` for a wrong name,
`AccessDeniedException` for a role that cannot read the secret, or a network error such as `ENOTFOUND`
for a region where Secrets Manager cannot be reached. When another attempt finds an AWS SSO session
that has ended, the error also gives its login command.

## Security notes

- The plugin never prints a secret value: not in the logs, not in an error message.
- Read the secrets with `cy.env()`, so they stay in Node, and type them with `{ log: false }`. On
  Cypress 15.x, set `allowCypressEnv: false`.
- Pass `{ log: false }` to the `updateSecret` task too.
- The local copy holds the secret in clear text: keep it out of Git.
- Keep credentials files outside the repository. Prefer AWS SSO profiles.
- Give write access to the secret only to people you trust: every test run loads what it holds.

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
