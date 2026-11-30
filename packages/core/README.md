# Handle AWS Secrets easily in any Node process

`aws-secrets-manager-core` loads an AWS Secrets Manager secret into a Node process: a test runner, a
setup file or a script. It is the engine of
[`cypress-aws-secrets-manager`](https://www.npmjs.com/package/cypress-aws-secrets-manager),
[`mocha-aws-secrets-manager`](https://www.npmjs.com/package/mocha-aws-secrets-manager) and
[`playwright-aws-secrets-manager`](https://www.npmjs.com/package/playwright-aws-secrets-manager), and it
ships their login scripts.

<h3 align="center">
  <a href="https://www.npmjs.com/package/aws-secrets-manager-core">
    <img src="https://img.shields.io/npm/v/aws-secrets-manager-core" align="center" />
  </a>
  <a href="https://www.npmjs.com/package/aws-secrets-manager-core">
    <img src="https://img.shields.io/npm/dm/aws-secrets-manager-core"  align="center" />
  </a>
  <a href="https://paypal.me/AlecMestroni?country.x=IT&locale.x=it_IT">
    <img src="https://raw.githubusercontent.com/alecmestroni/cypress-xray-junit-reporter/main/img/badge.svg" align="center" />
  </a>
</h3>

## Which package do you need?

| You use | Install | What you get |
| --- | --- | --- |
| Cypress | [`cypress-aws-secrets-manager`](https://www.npmjs.com/package/cypress-aws-secrets-manager) | The secret in `config.env`, and the `updateSecret` task. |
| Mocha | [`mocha-aws-secrets-manager`](https://www.npmjs.com/package/mocha-aws-secrets-manager) | One line in `.mocharc.js` loads the secret before any test file. |
| Playwright | [`playwright-aws-secrets-manager`](https://www.npmjs.com/package/playwright-aws-secrets-manager) | One import in `playwright.config` loads the secret, and a `secrets` fixture. |
| Another runner, a script or a tool | `aws-secrets-manager-core` | The functions of this README. |

Each wrapper installs the core for you. Install the core yourself only to use it directly.

## Table of Contents

- [How it works](#how-it-works)
- [Installation](#installation)
- [Quick start](#quick-start)
- [Configuration](#configuration)
  - [Options](#options)
  - [Where the options come from](#where-the-options-come-from)
  - [Login strategies](#login-strategies)
  - [Credentials file](#credentials-file)
- [Log in to AWS](#log-in-to-aws)
  - [How long a login lasts](#how-long-a-login-lasts)
  - [Login scripts](#login-scripts)
- [Update a secret](#update-a-secret)
- [Local copy](#local-copy)
- [Put the secret in process.env](#put-the-secret-in-processenv)
- [API reference](#api-reference)
- [Write a wrapper for another runner](#write-a-wrapper-for-another-runner)
- [What you see](#what-you-see)
- [Security notes](#security-notes)
- [Changes](#changes)

## How it works

1. You log in to AWS once a day, for example with `aws sso login --profile my-sso-profile`. The AWS
   CLI keeps the session on your machine, and every process uses it.
2. Your process calls the core before it needs a secret. The core reads the latest version of the
   secret from AWS Secrets Manager, in one call.
3. The secret goes into memory or into `process.env`. No file holds it, unless you ask for a
   [local copy](#local-copy). The logs print the key names, never a value.

## Installation

```bash
npm install --save-dev aws-secrets-manager-core
```

You need:

- Node 22 or later.
- AWS credentials: an AWS SSO profile, which `aws configure sso` of the
  [AWS CLI v2](https://docs.aws.amazon.com/cli/latest/userguide/getting-started-install.html) creates,
  or one of the other [login strategies](#login-strategies).
- A secret of the "key/value" type: a JSON object of key/value pairs. The core refuses a plaintext or
  binary secret, and never prints its value.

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

**2. Load it before the code that reads it.** The synchronous form waits for the secret, so the next
line can read it:

```js
// load-secrets.js: require it before everything else
const core = require('aws-secrets-manager-core')

const reply = core.loadSync({ baseDir: __dirname })
if (!reply.reused) core.publishToEnv(reply.secrets, { source: reply.options })
```

The asynchronous form fits a global setup, or any `async` function:

```js
// global-setup.js
const core = require('aws-secrets-manager-core')

module.exports = async () => {
  const options = await core.resolveOptions({ baseDir: __dirname })
  const secrets = await core.loadSecrets(options)
  core.publishToEnv(secrets, { source: options })
}
```

In a package with `"type": "module"`, a `.js` file is an ES module, which has no `require` and no
`module.exports`. There, name these files `load-secrets.cjs` and `global-setup.cjs`.

**3. Log in, then run.**

```bash
aws sso login --profile my-sso-profile
node --require ./load-secrets.js my-script.js
```

`process.env.MY_KEY` now holds the value of the key `MY_KEY`. A child process inherits the values,
and `loadSync` in it reuses them: it makes no second AWS call.

## Configuration

### Options

| Option | Required | Default | Meaning |
| --- | --- | --- | --- |
| `secretName` | Yes | | The secret name, or its full ARN. |
| `region` | Yes | | The AWS region of the secret, such as `eu-west-1`. A text that is no region name, such as `EU-WEST-1` or `eu_west_1`, stops before any AWS call. With an ARN, the core calls the region of the ARN. |
| `strategy` | No | `multi` | How to get AWS credentials. See [Login strategies](#login-strategies). |
| `profile` | No | | The AWS SSO profile of the `profile` strategy. |
| `pathToCredentials` | No | | The file of the `credentials` strategy. See [Credentials file](#credentials-file). |
| `kmsKeyId` | No | | The KMS key that `updateSecret` sends with the new value. Needed for a secret of another AWS account. |
| `localDir` | No | | The folder of the local copy. See [Local copy](#local-copy). |
| `baseDir` | No | `process.cwd()` | The folder that relative paths start from, and where the search for the configuration file starts. |
| `silent` | No | `false` | Hides the progress lines. The status line, the warnings and the errors still print. |
| `logger` | No | stderr | An object with `info` (or `log`), `warn` and `error` functions, such as `console` or a winston or pino logger. The progress lines go to `info`. The status line goes to `log`, or to `info` when `log` is missing or throws, as the `log` of winston does on a single text. Without a logger, every line goes to stderr, so stdout carries only the output of your program, such as a JSON report. |

`override` and `allowUnsafeKeys` are options of [`publishToEnv`](#put-the-secret-in-processenv). The
Mocha and Playwright wrappers read them from the same configuration file.

### Where the options come from

`resolveOptions` and `loadSync` read three sources. A later source wins over an earlier one:

1. **The configuration file.** The core looks for `aws-secrets.config.js`, `aws-secrets.config.cjs`,
   `aws-secrets.config.mjs` and `aws-secrets.config.json`, in this order. It looks in `baseDir`, then
   in each parent folder up to the root of the repository, the folder with `.git`. Outside a
   repository, it stops at the nearest folder with `package.json`, else it reads `baseDir` only, so a
   file above your project never runs. The nearest folder wins.
2. **The options in your code**, for example `loadSync({ baseDir: __dirname, silent: true })`.
3. **The environment variables**, so CI can change a value on the command line:

| Variable | Option |
| --- | --- |
| `AWS_SECRETS_NAME` | `secretName` |
| `AWS_SECRETS_REGION` | `region` |
| `AWS_SECRETS_PROFILE` | `profile` |
| `AWS_SSO_STRATEGY` | `strategy` |
| `AWS_SECRETS_LOCAL_DIR` | `localDir` |
| `ENV_LOG_MODE=silent` | `silent: true` |

In `AWS_SECRETS_NAME`, `AWS_SECRETS_REGION`, `AWS_SECRETS_PROFILE` and `AWS_SECRETS_LOCAL_DIR`, the text
`false` turns the option off, as `false` in your code does, and the text `true` stops with an error. So
`AWS_SECRETS_LOCAL_DIR=false` turns off the local copy that the configuration file sets. A relative
`AWS_SECRETS_LOCAL_DIR` starts from the current folder, so every `baseDir` finds the same copy.

About the configuration file:

- A `.js`, `.cjs` or `.mjs` file exports the options, or a function, sync or async, that returns them.
  In a package with `"type": "module"`, a `.js` file must use `export default`, or name the file
  `aws-secrets.config.cjs` and keep `module.exports`.
- A relative `localDir` or `pathToCredentials` starts from the folder of the file.
- A missing `secretName` or `region`, or an unknown strategy, stops with an error that names the key
  and where to set it, with the folders that the search read. A blank string counts as missing.
- An option of the wrong type stops in the same way, such as `"silent" must be true or false, not a
  string`. The paths and names take a string, `strategy` takes one of the strategy names, `silent` and
  `override` take `true` or `false`, `allowUnsafeKeys` takes a list of names, and `logger` takes an
  object with `info` (or `log`), `warn` and `error` functions.
- `false` turns off a path, a name or `baseDir`: the option counts as not set. So
  `localDir: !process.env.CI && '.secrets'` keeps a local copy outside CI only. A `false` in your code
  also turns off the value of the configuration file.

```text
"secretName" is missing. Set it in one of: aws-secrets.config.js, aws-secrets.config.cjs, aws-secrets.config.mjs, aws-secrets.config.json in "/work/app/e2e" or a parent folder up to "/work/app"; the options passed in code; the environment variable AWS_SECRETS_NAME.
```

`loadSecrets` and `updateSecret` take the options as you give them: they read no file and no variable.
Call `resolveOptions` first, as the [quick start](#quick-start) does.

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
  attempt can then read the secret with other credentials. When no attempt gets the secret and a login
  worked, the error says so: it names the strategy, the secret, the region and the AWS error, such as
  `ResourceNotFoundException`. A region where Secrets Manager cannot be reached, such as a region with a
  typo, gives the network error, such as `ENOTFOUND`. When another attempt finds an AWS SSO session
  that has ended, the error also gives its login command, for a secret in the account of that profile.
- With `unset`, `AWS_PROFILE` wins over the key variables: the AWS SDK for JavaScript skips the keys
  when a profile is set.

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
  `.js` file uses `module.exports`, or `export default` in a package with `"type": "module"`. A path without extension finds what `require()` finds: a `.js` or `.json` file,
  or the `index` of a folder.
- The core reads the file again at each call, so it sees changed credentials.
- A JavaScript file that does not run gives an error with the kind of the error and its line, never
  the text of the file, which holds your keys. Node gives no line for a syntax error in an `.mjs`
  file: then `node --check <file>` shows it.
- Keep the file outside your repository.

## Log in to AWS

The core never logs you in. It uses the login that the AWS CLI keeps.

```bash
aws configure sso                          # one time: creates the profile
aws sso login --profile my-sso-profile     # once a day
```

### How long a login lasts

The AWS CLI keeps the login in `~/.aws/sso/cache`, so one `aws sso login` serves every process on the
machine: Cypress, Mocha, Playwright, your scripts and the AWS CLI.

- The session lasts as long as the administrator of IAM Identity Center set: 8 hours by default.
- In that time, the AWS SDK renews the short role credentials on its own. Nothing asks you to log in.
- Each run reads the secret with that login, in one call. A worker reuses the secret of its runner.
- When the session ends, the run stops. The first line of the error says so and gives the command to
  copy: `aws sso login --profile my-sso-profile`. The SSO login script below runs it for you, and only
  when the session has ended.

### Login scripts

The core ships two pairs of bash scripts. Each pair logs you in to AWS only when needed, then runs
your command:

| Method | Your settings file | The login script that it runs |
| --- | --- | --- |
| AWS SSO | `sh/sso/aws_authenticate.sh` | `sh/sso/aws_sso.sh`: checks your SSO session, and logs you in when it has ended. It stops when the profile reaches another account than `ACCOUNT_ID_<ENV>`. |
| Assume role | `sh/assume_role/aws_authenticate.sh` | `sh/assume_role/aws_assume_role.sh`: assumes the role of the environment, and logs you in when needed. |

**1. Copy the settings file into your project once**, then fill it in and commit it:

```bash
cp node_modules/aws-secrets-manager-core/sh/sso/aws_authenticate.sh .
```

- The SSO file holds `AWS_PROFILE_<ENV>` and `ACCOUNT_ID_<ENV>` for each environment: `TEST`, `STAGE`,
  `PROD` and `LOCAL`, or your own names.
- The assume-role file also holds `ROLE_NAME`, `AWS_USER_ID_FILE_NAME`, and `USER_IDENTIFIER_PREFIX`
  or `USER_IDENTIFIER_SUFFIX`.

**2. Start your command through it**, for example in `package.json`:

```json
{
  "scripts": {
    "test:e2e": "bash aws_authenticate.sh test \"npx playwright test\""
  }
}
```

The first argument names the environment: `test` picks `AWS_PROFILE_TEST` and `ACCOUNT_ID_TEST`. It
holds letters, digits and `_` only. The script stops at once on any other name. The second argument is
the command to run after the login, as one argument. The script splits it on spaces and runs the words
without a shell: quotes inside the command, `&&` and `VAR=value` do not work, and a `*` expands to file
names. Put such a command in an npm script, and pass `"npm run <script>"`.

Good to know:

- Your copy holds only your settings. It runs the login script of the installed package, so
  `npm update` brings the fixes. Nothing is downloaded at run time.
- Node finds the package from the folder of your copy, so the copy can stay in a subfolder. With pnpm,
  it also looks through the wrappers, so at run time a wrapper alone is enough. The `cp` command needs
  the core at the top of `node_modules`: with pnpm and a wrapper only, run
  `pnpm add -D aws-secrets-manager-core` first.
- Read the scripts before the first run, because they run with your AWS credentials.
- Run your copy with `bash`. `sh aws_authenticate.sh`, as the 2.3.4 README showed, works too: your copy
  starts again with bash, also where `sh` is dash (Debian, Ubuntu and WSL).
- On Windows, Git can write your copy with CRLF line ends, and bash cannot run such a file. Keep LF
  with this line in the `.gitattributes` of your project: `*.sh text eol=lf`.
- A copy made up to version 2.3.4 of `cypress-aws-secrets-manager` downloads its login script at every
  run. Such a copy now stops and prints the migration steps: see
  [MIGRATION.md](https://github.com/alecmestroni/cypress-aws-secrets-manager/blob/main/MIGRATION.md#login-scripts).

About the assume-role script:

- It checks its tools before it reads your AWS profiles. jq and the AWS CLI 2 are required: the
  script asks before it installs one with Homebrew, or jq with `apt-get` on a Linux without Homebrew.
  It never runs a downloaded installer script, so it does not install Homebrew or Node.js: it says
  where to get them. The login needs no Node.js 22, so an older Node.js gives a warning only. With the
  AWS CLI 1, it stops, names the version that it found and gives the install page of the AWS CLI 2.
- It asks for your identifier. With `USER_IDENTIFIER_PREFIX`, the identifier must start with one of
  the prefixes. With `USER_IDENTIFIER_SUFFIX`, it must end with one of the suffixes. The check ignores
  case, and reads each prefix or suffix as text.
- It keeps your user name and your choice of method in `aws_user_identifier.json`, next to your copy
  of `aws_authenticate.sh`. The file is personal: add it to `.gitignore`.
- Its `credentials` method replaces the `[default]` profile of `~/.aws/credentials`, keeps the other
  profiles, and keeps the file readable by its owner only. Your command reads that profile: the script
  hides the AWS key variables of your shell from it, because the AWS SDK reads those first.
- Its `export` method gives the role keys to the command of that run only. A script cannot set the
  variables of your terminal, so the next run assumes the role again.
- On WSL, when the AWS CLI cannot open a browser, open the URL that it prints. The script then offers
  to install `wslu`, which opens the Windows browser at the next login. The script edits no shell
  startup file, except the `BROWSER` line of `~/.bashrc` that you accept on WSL.

## Update a secret

```js
const core = require('aws-secrets-manager-core')

const options = await core.resolveOptions({ baseDir: __dirname })
await core.updateSecret(options, { apiKey: 'new-value' })
```

`updateSecret` reads the stored secret, merges the new values into it, writes it back, and returns
the response of AWS. With `localDir`, it also rewrites the local copies of the secret, because the
local copy wins on the next run: see [Local copy](#local-copy). With `kmsKeyId`, it sends that KMS key
with the new value.

- A key whose value is `undefined` stays as it is. A `null` value is stored as `null`.
- Each value must be one that JSON holds: a text, a number, `true`, `false`, `null`, a list or an
  object. These stop the update before any AWS call, also inside a list or an object: a function, a
  Symbol, a BigInt, `NaN`, `Infinity`, an invalid `Date`, a `toJSON()` that returns nothing, and an
  object that JSON writes as `{}`, such as a `Map`, a `Set`, a `RegExp`, an `Error`, a `Promise`, a
  `URLSearchParams` or an object of a class with no own keys. The error names the path of the value,
  such as `The value of "db.hosts[0]" is a Map, which JSON cannot hold.` A valid `Date` is stored as
  its JSON text, and an object of a class with fields as its fields.
- The merge replaces each top-level key as a whole, also when it holds an object:
  `{ db: { host: 'new-host' } }` removes the other keys of the stored `db`. To change one key inside an
  object, pass the whole object, such as `{ db: { ...secrets.db, host: 'new-host' } }`.
- The keys that you do not change keep their stored text, numbers too: `1.0` stays `1.0`, and a large
  integer keeps every digit. This needs `JSON.rawJSON`, which Node 22 has: Node 20 writes such numbers
  again in their JavaScript form.
- The updates of one secret run one at a time on the same machine: in one process, and across the
  processes of the machine, such as parallel workers. The name and the full ARN of a secret share the
  lock. A waiting update stops after 120 seconds, with an error that names the lock folder in the temp
  folder.
- For some seconds after a write, Secrets Manager can still answer a read with the version before it.
  So `updateSecret` waits until a read returns the version that it wrote, for up to 10 seconds. During
  the next minute, an update on the same machine reads again while it gets an older version. If it
  still gets one after 10 seconds, it stops with an error, before it writes, so no key goes. It knows
  the secret by its ARN, so a secret of the same name in another AWS account does not wait.
- Two machines that update the same secret at the same time can still lose one of the merges, such as
  two CI jobs. Let one job at a time update a secret.

## Local copy

By default no file holds the secret. With `localDir`, the first run writes the secret to a JSON file,
and the next runs read the file and make no AWS call. It helps when your AWS login does not last for
the whole test session, such as an assume-role chain limited to one hour, and to work offline.

- The file is `<localDir>/<secret name>.json`: `my-team/e2e` gives `.secrets/my-team/e2e.json`. A full
  ARN gives the file of the name in it, with the random suffix: `.secrets/my-team/e2e-AbCdEf.json`. So
  the secrets of one name in two AWS accounts or two regions, loaded by full ARN, keep two copies. A
  secret name cannot place the file outside `localDir`.
- A name gives one file for every region and every account, and so does an ARN without the random
  suffix, which gives the file of its name. To load one name in two regions or two accounts, give each
  its own `localDir`, or load them by full ARN.
- The path is normalized, so the names `a//b`, `a/./b`, `a/x/../b` and `/a/b` share the file of `a/b`.
  On a disk that ignores case, as macOS and Windows do by default, `A/B` shares it too. Secrets
  Manager keeps these names apart: do not load two of them with one `localDir`.
- The file holds the secret in clear text, readable by your user only: mode `0600`, and `0700` for a
  folder that the core creates. A folder that exists keeps its mode. A copy that an older version
  wrote readable by other users becomes owner-only at its next read, and before `updateSecret` writes
  into it.
- The local copy wins over AWS. Delete the file to read AWS again.
- `updateSecret` rewrites the copy of the name or ARN that you pass, and the other copy of the same
  secret when it exists: the copy of the full ARN after an update by name, and the copy of the name
  after an update by full ARN. A name can be a secret of another account, so the copy of the name
  changes only when AWS gave this ARN for the name: at a load by name in the same process, or at the
  one read by name that the update makes when a copy or `process.env` holds the name. When AWS does
  not tell, that copy stays as it is, and a warning names it.
- When `updateSecret` cannot write a copy, AWS keeps the update and the copy is deleted, with a
  warning, so the next run reads AWS. A copy that can be neither written nor deleted stops the update
  with an error that names it: delete it, or the next run reads the old values.
- Add the folder to `.gitignore`, or use an absolute path outside the repository.

## Put the secret in process.env

`publishToEnv(secrets, options)` does for any process what the Mocha and Playwright wrappers do:

```js
core.publishToEnv(secrets, {
  source: options, // writes the region, the name and the ARN to AWS_SECRETS_SOURCE
  override: false, // true replaces a variable that holds another value
  allowUnsafeKeys: [], // the keys that make programs run code, to put in process.env all the same
  onSkip: (key, reason) => {}, // called for each skipped key, with the reason
  onlySkipped: false // true for a reuse: try again only the keys that the last publish skipped
})
```

- Each key goes into `process.env` as text. A number or a boolean gives its text (`8443`, `true`), an
  object or an array its JSON. A number goes through JavaScript first: `1.0` gives `1`, and an integer
  larger than 2^53 loses its last digits. Store such a value as text in the secret.
- A `null` value stays out. It also removes a variable that still holds the value published last, as
  after an update that sets the key to `null`. A variable that you set yourself stays. A `null` value
  is no skip: the list of skipped keys and `onSkip` leave it out.
- The whole secret goes into `AWS_SECRETS_JSON`, as JSON. With `source`, its region, its name or its ARN as
  written, and the full ARN when AWS gave it, go into `AWS_SECRETS_SOURCE`. Child processes inherit both, so
  `readSecrets()` and `loadSync` work in them without AWS, with a name, a full ARN or a partial ARN.
- A variable that already holds another value stays as it is, unless `override` is true. A variable
  that still holds the value published last, by this process or a parent process, is refreshed.
- A key that is not a valid variable name stays out: an empty name, or one with `=` or a NUL character.
  A value with a NUL character stays out too, because the system would cut it at that character.
- The keys `AWS_SECRETS_JSON`, `AWS_SECRETS_SOURCE` and `AWS_SECRETS_SKIPPED`, in any case, stay out:
  the core sets these variables itself.
- A key that makes programs run code stays out, unless `allowUnsafeKeys` lists it.
- It returns the names of the keys it skipped. Each one stays in `AWS_SECRETS_JSON`. `onSkip` gets
  the reason of each: `'invalid'` for a name or a value that cannot go in `process.env`, or a reserved
  name, `'unsafe'` for a key that makes programs run code, and `'set'` for a variable that holds
  another value. Only `'set'` yields to `override`. An `onSkip` that is not a function or `null` stops
  before the first variable changes.
- `AWS_SECRETS_SKIPPED` names the keys that it skipped for `'set'` or `'unsafe'`: the keys that
  `override` or `allowUnsafeKeys` can let in. It holds names only, never a value, and a publish that
  skips no such key removes it. With `onlySkipped: true`, `publishToEnv()` tries only these keys again,
  with its own options, and leaves every other key as the process has it. A reuse in a worker or a child
  process then never undoes a change that the process made after the load, such as a value that a
  global setup gives. Without the variable, it places nothing.
- AWS limits a secret to 64 KB, and one variable holds 128 KB on Linux, so child processes start with
  any secret.
- `AWS_SECRETS_JSON` holds one secret: a second `publishToEnv()` replaces it.

`isUnsafeEnvName(name)` names the keys that make programs run code: a program in a child process would
run code that the value names or holds. It ignores case, because Windows does:

- Node and npm: `NODE_OPTIONS`, `NODE_PATH` and every name that starts with `NPM_CONFIG_`, which npm
  reads as its settings.
- bash and sh: `BASH_ENV`, `SHELLOPTS`, `BASHOPTS`, `PS4` and every name that starts with `BASH_FUNC_`.
- git: `GIT_SSH`, `GIT_SSH_COMMAND`, `GIT_PROXY_COMMAND`, `GIT_EXTERNAL_DIFF`, `GIT_ASKPASS`,
  `GIT_EXEC_PATH`, `GIT_TEMPLATE_DIR`, `GIT_EDITOR`, `GIT_SEQUENCE_EDITOR`, `GIT_PAGER`, every name
  that starts with `GIT_CONFIG`, and the fallbacks that git runs: `EDITOR`, `VISUAL`, `PAGER` and
  `SSH_ASKPASS`.
- The system loader: `PATH`, `LD_PRELOAD`, `LD_LIBRARY_PATH`, `LD_AUDIT` and every name that starts
  with `DYLD_`.

Other programs read other names, so no list is complete. The list also lets through a variable that
changes where a program connects, such as `HTTPS_PROXY` or `AWS_ENDPOINT_URL`. Who can write the
secret can set a variable in every process that loads it: give that access only to people you trust.

## API reference

| Function | What it does |
| --- | --- |
| `resolveOptions(options?, { env }?)` | Merges the configuration file, `options` and the environment variables. Then it checks `secretName`, `region`, `strategy` and the type of each option, makes `baseDir` absolute, and drops the options that `false` turns off. |
| `loadSecrets(options)` | Returns the secret as an object: from the local copy when it exists, else from AWS, and then writes the local copy. |
| `loadSync(options?)` | Resolves the options and loads the secret in a child Node process, and waits for it. Returns `{ reused: true, options }` when this process or a parent process already published the same secret (see `hasSecretsFor`), else `{ reused: false, secrets, options }`. After a reuse, `readSecrets()` gives the secret, and `options` lets you publish it again with your own `override` or `allowUnsafeKeys`. The child writes its logs to the same stderr, and sends the secret back on a private pipe. The options cannot hold a `logger`, because a function cannot reach the child. |
| `updateSecret(options, values)` | Merges `values` into the stored secret and into the local copy. Returns the response of AWS. |
| `publishToEnv(secrets, { source, override, allowUnsafeKeys, onSkip, env }?)` | Puts the secret in `process.env`, or in `env`. Returns the names of the skipped keys, and gives the reason of each to `onSkip`. |
| `readSecrets({ env }?)` | Returns the secret that this process published, else parses the `AWS_SECRETS_JSON` that a parent process left, else `undefined`. |
| `hasSecrets({ env }?)` | Says whether `readSecrets()` finds a secret. |
| `hasSecretsFor(options, { env }?)` | Says whether this process or a parent process published the same secret. Two full ARNs are the same secret when they are equal, and two names when their regions are equal too. A name and a full ARN are the same secret only when AWS gave that ARN for the name. |
| `isUnsafeEnvName(name)` | Says whether a key makes programs run code. See [above](#put-the-secret-in-processenv). |
| `createLogger({ logger, silent }?)` | Returns the logger of the core: stderr by default. |
| `checkOnMandatoryKeys(object, keys, log?)` | Logs the missing keys, and throws, when a key of `keys` is missing in `object`, or holds a falsy value such as `''`, `0` or `false`. |
| `isPlainObject(value)` | Says whether `value` is a plain object: not a list, a `Map`, a `Date` or `null`. |
| `resetEnvState()` | A test helper: forgets the memory, as a new process would. |
| `STRATEGIES`, `CONFIG_FILES`, `ENV_OPTIONS`, `JSON_VARIABLE`, `SOURCE_VARIABLE`, `SKIPPED_VARIABLE`, `separator` | The constants that the wrappers share. |

The types are in [`index.d.ts`](https://github.com/alecmestroni/cypress-aws-secrets-manager/blob/main/packages/core/index.d.ts).
They need neither the Node types nor the AWS SDK types: the package declares
`UpdateSecretCommandOutput`, the result of `updateSecret`, and it fits the AWS SDK type of the same name
both ways, also with `exactOptionalPropertyTypes`.

## Write a wrapper for another runner

A wrapper does three things, as the Mocha and Playwright wrappers do:

1. It loads the secret before the runner reads its configuration: `loadSync`, in a file that the runner
   loads first.
2. It puts the secret where the tests read it: `publishToEnv`, or the configuration object of the
   runner, as the Cypress plugin does with `config.env`.
3. It lets the workers reuse the secret: in a process that inherited it, `loadSync` returns
   `reused: true` and `readSecrets()` returns the secret. When the call asks for `override` or for
   unsafe keys, the wrapper publishes the secret again with the `options` of the reply.

The [Mocha wrapper](https://github.com/alecmestroni/cypress-aws-secrets-manager/blob/main/packages/mocha/index.js)
is about 80 lines.

## What you see

The core writes its lines to stderr, so stdout stays free for the output of your program, such as a
JSON report. A load:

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

When the AWS SSO session has ended, the run stops. The error gives the command to copy, then the
details of the AWS SDK:

```text
⚠️  The AWS SSO session has ended
ERROR: The AWS SSO session of profile "my-sso-profile" has ended. Log in again with this command, then start the run again:
  aws sso login --profile my-sso-profile
```

## Security notes

- The core never prints a secret value: not in the logs, not in an error message.
- With `loadSync`, the child process sends the secret back on a private pipe, never on stdout or
  stderr.
- `AWS_SECRETS_JSON` and every published key are visible to every child process. Do not print
  `process.env`, and do not upload it with a report or a trace.
- The local copy holds the secret in clear text: keep it out of Git.
- `updateSecret` keeps a lock folder and a record of its last write in the temp folder. Their names and
  the record hold a hash of the secret: no name, no account ID and no value.
- Keep credentials files outside the repository. Prefer AWS SSO profiles.
- Who can write the secret can set a variable in every process that loads it: give that access only to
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
