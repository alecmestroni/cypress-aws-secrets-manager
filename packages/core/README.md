# aws-secrets-manager-core

Load one AWS Secrets Manager secret, a JSON object of key/value pairs, for any test runner.

Most projects do not install this package directly. Install the wrapper for your runner, and it brings
the core with it:

| Runner | Package |
| --- | --- |
| Cypress | [`cypress-aws-secrets-manager`](https://github.com/alecmestroni/cypress-aws-secrets-manager/tree/main/packages/cypress#readme) |
| Mocha | [`mocha-aws-secrets-manager`](https://github.com/alecmestroni/cypress-aws-secrets-manager/tree/main/packages/mocha#readme) |
| Playwright | [`playwright-aws-secrets-manager`](https://github.com/alecmestroni/cypress-aws-secrets-manager/tree/main/packages/playwright#readme) |

Use the core directly to write a wrapper for another runner, or to use the login scripts alone.

```bash
npm install --save-dev aws-secrets-manager-core
```

Node 22 or later.

## loadSecrets(options)

```js
const { loadSecrets } = require('aws-secrets-manager-core')

const secrets = await loadSecrets({ secretName: 'my-project/test', region: 'eu-west-1' })
```

It returns the secret as an object. With `localDir`, it reads the local copy when the file exists, and
calls no AWS. Otherwise it fetches the secret, and then writes the local copy.

| Option | Meaning |
| --- | --- |
| `secretName` | Required. The secret name, or its full ARN. |
| `region` | Required. The AWS region of the secret. |
| `strategy` | How to get AWS credentials. Default `multi`. See [Strategies](#strategies). |
| `profile` | The AWS SSO profile, for the `profile` strategy. |
| `pathToCredentials` | A JSON or JS file with `accessKeyId`, `secretAccessKey` and optionally `sessionToken`, for the `credentials` strategy. A path without extension names a JSON file, or finds what `require()` finds: a `.js` or `.json` file, or the `index` of a folder. A `.js`, `.cjs` or `.mjs` file exports the object, with `module.exports` or, in an ES module, `export default`. |
| `kmsKeyId` | Sent with `updateSecret` only. |
| `localDir` | The folder of the local copy. The local copy wins over AWS. |
| `baseDir` | The folder that relative paths start from, and where `resolveOptions` starts the search for the configuration file. Default `process.cwd()`. |
| `silent` | Hides the progress lines. The status lines, warnings and errors still print. |
| `logger` | An object with `info`, `warn` and `error`, and optionally `log`. Without it, every line goes to stderr, so that stdout carries only the output of the runner, such as a JSON report. |

The local copy is owner-only: the file gets mode 0600, and a folder that the package creates gets
0700. A folder that exists keeps its mode. A copy that an older version wrote readable by other users
becomes owner-only at its next read. A secret name cannot place the file outside `localDir`. Add
`localDir` to your `.gitignore`.

## updateSecret(options, values)

Merges `values` into the stored secret and returns the AWS response. With `localDir`, it also
rewrites the local copy, because the local copy wins on the next run.

```js
await updateSecret(options, { apiKey: 'new-value' })
```

## Strategies

| Strategy | Credentials |
| --- | --- |
| `profile` | The AWS SSO profile in `profile`. |
| `default` | The AWS SSO profile `default`. |
| `unset` | The AWS SDK default chain: environment variables, the shared AWS files, then a container or instance role. |
| `credentials` | The file in `pathToCredentials`. |
| `multi` | Tries `profile`, `default`, `unset`, then `credentials`, and stops at the first that works. |

## For wrapper authors

These functions do the work that every runner wrapper needs. Only `loadSync` loads the AWS SDK, and
it does so in a child process.

- `resolveOptions(options, { env })` merges, lowest first, a configuration file, then `options`, then
  the environment. The file is the first of `aws-secrets.config.js`, `.cjs`, `.mjs` and `.json` in
  `baseDir`, else in the nearest parent folder, up to the repository root (the folder that holds
  `.git`). Outside a repository, the search stops at the nearest folder with `package.json`, else it
  reads `baseDir` only, so a configuration file above the project never runs. A relative path in a
  file of a parent folder starts from that folder. The variables are `AWS_SECRETS_NAME`,
  `AWS_SECRETS_REGION`, `AWS_SECRETS_PROFILE`, `AWS_SSO_STRATEGY` and `AWS_SECRETS_LOCAL_DIR`, and
  `ENV_LOG_MODE=silent` sets `silent`. It validates `secretName`, `region` and `strategy`, and makes
  `baseDir` absolute.
- `loadSync(options)` resolves the options and loads the secret in a child Node process, and waits
  for it. A config file can then read the secret on its next line, as with dotenv. It returns
  `{ reused: true }` when this process or a parent process already published the secret of the same
  name and region, else `{ reused: false, secrets, options }`, with the resolved options. The child
  writes its logs to the same stderr, and sends the secret back on a private pipe. The
  options cannot hold a logger, because a function cannot reach the child.
- `publishToEnv(secrets, { override, env, source, allowUnsafeKeys })` puts each value in `process.env` as text, and
  the whole secret, as JSON, in `AWS_SECRETS_JSON`. A number or a boolean gives its text, an object or
  an array its JSON, as `jq tostring` does, and a `null` value stays out. With `source`, the options
  that named the secret, it writes their region and name to `AWS_SECRETS_SOURCE`. Child processes
  inherit all three. A variable that still holds the value published last, by this process or by a
  parent process, is refreshed. Any other variable that holds another value stays as it is, unless
  `override` is true. A key that makes programs run code stays out of the environment, unless
  `allowUnsafeKeys` lists it: `isUnsafeEnvName(name)` names them. It returns the names of the keys it
  skipped, and each one stays in `AWS_SECRETS_JSON`.
- `readSecrets()` returns the secret of this process, or parses the `AWS_SECRETS_JSON` that a parent
  process left. `hasSecrets()` says whether either exists. `hasSecretsFor(options)` says whether this
  process or a parent process published the secret of the same name and region.
- `isUnsafeEnvName(name)` is true for a name that makes a program in a child process run code that the
  value names or holds. It ignores case, because Windows does.
  - Node and npm: `NODE_OPTIONS`, `NODE_PATH` and every name that starts with `NPM_CONFIG_`, which npm
    reads as its settings.
  - bash and sh: `BASH_ENV`, `SHELLOPTS`, `BASHOPTS`, `PS4` and every name that starts with `BASH_FUNC_`.
  - git: `GIT_SSH`, `GIT_SSH_COMMAND`, `GIT_PROXY_COMMAND`, `GIT_EXTERNAL_DIFF`, `GIT_ASKPASS`, `GIT_EXEC_PATH`,
    `GIT_TEMPLATE_DIR`, `GIT_EDITOR`, `GIT_SEQUENCE_EDITOR`, `GIT_PAGER`, every name that starts with
    `GIT_CONFIG`, and the fallbacks that git runs: `EDITOR`, `VISUAL`, `PAGER` and `SSH_ASKPASS`.
  - The system loader: `PATH`, `LD_PRELOAD`, `LD_LIBRARY_PATH`, `LD_AUDIT` and every name that starts with `DYLD_`.

  Other programs read other names, so no list is complete. The list also lets through a variable that
  changes where a program connects, such as `HTTPS_PROXY` or `AWS_ENDPOINT_URL`. Who can write the
  secret can set a variable in every process that loads it: give that access only to people you trust.
- `createLogger`, `checkOnMandatoryKeys`, `isPlainObject`, `STRATEGIES`, `CONFIG_FILES`,
  `ENV_OPTIONS`, `JSON_VARIABLE` and `SOURCE_VARIABLE` are the building blocks that the wrappers
  share.

The types are in [`index.d.ts`](https://github.com/alecmestroni/cypress-aws-secrets-manager/blob/main/packages/core/index.d.ts).

## How long a login lasts

The package never logs you in. It uses the login that the AWS CLI keeps in `~/.aws/sso/cache`, so
one `aws sso login` serves every process on the machine: Cypress, Mocha, Playwright and the AWS CLI.

- The session lasts as long as the administrator of IAM Identity Center set: 8 hours by default.
- In that time, the AWS SDK renews the short role credentials on its own. Nothing asks you to log in.
- Each run reads the secret with that login, in one call. A worker reuses the secret of its runner.
- When the session ends, the run stops. The first line of the error says so and gives the command to
  copy: `aws sso login --profile <profile>`. The SSO login script below runs it for you, and only
  when the session has ended.

## Login scripts

The package ships two pairs of bash scripts that log you in to AWS, then run your command:

- AWS SSO: `sh/sso/aws_authenticate.sh` runs `sh/sso/aws_sso.sh`.
- Assume role: `sh/assume_role/aws_authenticate.sh` runs `sh/assume_role/aws_assume_role.sh`.

Copy `aws_authenticate.sh` into your project once, fill in your settings, and commit it:

```bash
cp node_modules/aws-secrets-manager-core/sh/sso/aws_authenticate.sh .
```

```json
{
  "scripts": {
    "test:e2e": "bash aws_authenticate.sh test \"npx cypress run\""
  }
}
```

The first argument names the environment: `test` picks `AWS_PROFILE_TEST` and `ACCOUNT_ID_TEST` in
your copy. It holds letters, digits and `_` only. The script stops at once on any other name.

Your copy holds only your settings. It runs the login script of the installed package, so
`npm update` brings the fixes. Node finds the package from the folder of your copy. With pnpm, it
also looks through the wrappers, so a wrapper alone is enough. Read the scripts before the first run,
because they run with your AWS credentials. Run your copy with `bash`. `sh aws_authenticate.sh`, as
the 2.3.4 README showed, works too: your copy starts again with bash, also where `sh` is dash
(Debian, Ubuntu and WSL).
On Windows, Git can write your copy with CRLF line ends, and bash cannot run such a file. Keep LF with
this line in the `.gitattributes` of your project: `*.sh text eol=lf`.

The assume-role script checks its tools before it reads your AWS profiles. jq and the AWS CLI 2 are
required: the script asks before it installs one with Homebrew, or jq with `apt-get` on a Linux
without Homebrew. It never runs a downloaded installer script, so it does not install Homebrew or
Node.js: it says where to get them. The login needs no Node.js 22, so an older Node.js gives a
warning only, and the login goes on.

On WSL, when the AWS CLI cannot open a browser, open the URL that it prints. The script then offers
to install `wslu`, which opens the Windows browser at the next login. The script edits no shell
startup file, except the `BROWSER` line of `~/.bashrc` that you accept on WSL.

The `credentials` method of `aws_assume_role.sh` replaces the `[default]` profile of
`~/.aws/credentials`, keeps the other profiles, and keeps the file readable by its owner only.

The assume-role script asks for your identifier. With `USER_IDENTIFIER_PREFIX`, it must start with one
of the prefixes. With `USER_IDENTIFIER_SUFFIX`, it must end with one of the suffixes. The check ignores
case, and reads each prefix or suffix as text.

The assume-role script keeps your user name and your choice of method in `aws_user_identifier.json`,
next to your copy of `aws_authenticate.sh`, as 2.x did. The file is personal: add it to `.gitignore`.

## License

MIT
