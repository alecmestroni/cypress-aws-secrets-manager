# Migrating from 2.x to 3.0.0

Version 3.0.0 splits the plugin into four packages. The AWS logic moves to
[`aws-secrets-manager-core`](packages/core/README.md), and
[`cypress-aws-secrets-manager`](packages/cypress/README.md) becomes a thin Cypress adapter over it.
Two new packages bring the same secrets to [Mocha](packages/mocha/README.md) and
[Playwright](packages/playwright/README.md). The core and the two new wrappers start at 1.0.0, and
each package has its own version number from now on.

For a Cypress user, the upgrade takes three steps:

1. Use Node 22 or later.
2. Update the plugin: `npm install --save-dev cypress-aws-secrets-manager@3`.
3. If you use the login scripts, replace your `aws_authenticate.sh`. See [Login scripts](#login-scripts).

`cypress.config.js`, `getSecretFromAWS`, the `updateSecret` task and every environment variable stay
the same. The package also exports `updateSecret`, to call in Node: 2.x exported `getSecretFromAWS`
only. The TypeScript types are stricter: see [Types](#types). A config that sets both config names
now loads another secret: see [Behaviour changes from the review](#behaviour-changes-from-the-review).

## Node 22

Node 20 reached its end of life in April 2026.
The AWS SDK releases published after the first week of January 2027 need Node 22. 3.0.0 accepts every later SDK release.
On an older Node, npm prints an engine warning, and the SDK can fail at run time. On Node 20,
`updateSecret` also writes the numbers that it does not change again in their JavaScript form: `1.50`
becomes `1.5`, and an integer larger than 2^53 loses its last digits.

## Login scripts

Up to 2.3.4, `aws_authenticate.sh` downloaded its login script (`aws_sso.sh` or
`aws_assume_role.sh`) from the `main` branch of this repository at every run. Whatever the branch
held at that moment then ran with your AWS credentials.

From 3.0.0, the login scripts ship in the npm package `aws-secrets-manager-core`. Your
`aws_authenticate.sh` holds only your settings, and it runs the login script of the installed
package. `npm update` brings the fixes, in a version that you can review and pin.

**An old copy stops when bash runs it.** The files that old copies download now print these lines
and exit with code 1, so your tests do not start without a login:

```text
❌ This aws_authenticate.sh downloads its login script from GitHub at every run. cypress-aws-secrets-manager 3.0.0 no longer supports that.
   Replace it with the 3.0.0 version: it runs the login script of the npm package aws-secrets-manager-core.
   Steps: https://github.com/alecmestroni/cypress-aws-secrets-manager/blob/main/MIGRATION.md#login-scripts
```

This happens also if you stay on 2.x, because the old file downloads from `main`, not from the
package that you installed.

dash, the `sh` of Debian, Ubuntu and WSL, cannot run the old copies, so it never shows this message.
The old SSO copy still runs your command without a login. The old assume-role copy stops with
`Syntax error: "(" unexpected`, and your command does not run. The new copy logs in also when `sh`
starts it, because it starts again with bash. A `package.json` script with `sh aws_authenticate.sh`,
as the 2.3.4 README showed, can stay.

To migrate:

1. Install 3.0.0: `npm install --save-dev cypress-aws-secrets-manager@3`. It brings
   `aws-secrets-manager-core` with it.
   To stay on 2.x of the plugin, install the core alone for the scripts:
   `npm install --save-dev aws-secrets-manager-core`.
2. Copy the new template next to your old file:
   - AWS SSO:
     `cp node_modules/aws-secrets-manager-core/sh/sso/aws_authenticate.sh aws_authenticate.sh.new`
   - Assume role:
     `cp node_modules/aws-secrets-manager-core/sh/assume_role/aws_authenticate.sh aws_authenticate.sh.new`
3. Move your settings from the old file into the new one: `AWS_PROFILE_<ENV>` and `ACCOUNT_ID_<ENV>`,
   and for assume role also `ROLE_NAME`, `USER_IDENTIFIER_PREFIX` or `USER_IDENTIFIER_SUFFIX`, and
   `AWS_USER_ID_FILE_NAME`. Then replace the old file with the new one.
4. Delete the `aws_assume_role.sh` that the old file downloaded next to itself. The AWS SSO
   template saved its script under that name too. Nothing uses it any more.
5. Run your usual command, for example `npm run cy:open`. Your `package.json` scripts do not change.

The new file uses Node to find the installed package, so Node must be on `PATH`. It finds the
package from its own folder upwards, so the file can stay in a subfolder of your project. With pnpm,
it finds the core through the plugin, so you do not need a direct dependency. Yarn Plug'n'Play is
not tested.

The assume-role script no longer installs Node.js or Homebrew. An old Node.js gives a warning, and
the login goes on. Without Homebrew, the script gives the address of the installer of Homebrew, and
the install steps of the AWS CLI. jq installs with `apt-get` on a Linux without Homebrew.

## Changed messages

If a script or a test of yours matches the text that the plugin prints, check these changes:

- An error no longer starts with `Error: `. An AWS error keeps its name, for example
  `ResourceNotFoundException: Secrets Manager can't find the specified secret.`
- A strategy without the option it needs says so: `The 'profile' strategy needs the 'profile' option`
  and `The 'credentials' strategy needs the 'pathToCredentials' option`.
- An ended AWS SSO session is no longer an `Incorrect plugin configuration!`. The title is
  `The AWS SSO session has ended`, and the error starts with
  `The AWS SSO session of profile "<profile>" has ended. Log in again with this command, then start the run again:`,
  followed by `aws sso login --profile <profile>`.
- An unknown `AWS_SSO_STRATEGY` fails before any AWS call:
  `Invalid strategy "<value>". Use one of: profile, default, unset, credentials, multi.` A strategy that
  is not a text names its kind: `Invalid strategy: a list. Use one of: ...`.
- A `region` that is no AWS region name, such as `EU-WEST-1` or `eu_west_1`, fails before any AWS call:
  `"region" must be an AWS region name, such as eu-west-1, not "EU-WEST-1".`
- A setting of the wrong type fails before any AWS call, and names the setting, such as
  `"kmsKeyId" must be a text, not a number` or `AWS_SECRETS_LOCAL_DIR must be a folder name, not true.`
  `false` counts as not set, as in 2.x.
- A missing local copy prints one line, `Local copy not found: fetching the secret from AWS Secrets Manager.`,
  then fetches the secret.
- An error about the local copy names the file: `Cannot read the local copy "<path>"`,
  `The local copy "<path>" is not valid JSON`, or
  `The local copy "<path>" must hold a JSON object of key/value pairs`.
- The update log no longer prints `kmsKeyId: undefined` when you do not set a KMS key.
- When every `multi` attempt fails, the error lists the reason of each attempt.
- The warning for a missing configuration names the documented key:
  `⚠️  Missing AWS_SECRET_MANAGER_CONFIG in env variables. Continuing without secrets!`
- An `AWS_SECRET_MANAGER_CONFIG` that is text, not an object, fails with
  `AWS_SECRET_MANAGER_CONFIG must be an object with secretName and region, such as {"secretName":"my-team/e2e","region":"eu-west-1"}`.
- The login scripts stop on an environment name with a character other than a letter, a digit or `_`:
  `❌ Invalid environment name "<name>". Use letters, digits and _ only, for example: test`.
- In suffix mode, the assume-role script says that the identifier must end with a suffix:
  `It must end with one of: <suffixes>.`
- The assume-role script warns about an old Node.js, and the login goes on:
  `Node.js <version> is older than 22.`
- When a `multi` login works and Secrets Manager does not give the secret, the error says so:
  `The login of the "<strategy>" strategy worked, but Secrets Manager did not give the secret "<name>" in region <region>: <AWS error>`.
  When Secrets Manager cannot be reached, the error says
  `The login of the "<strategy>" strategy worked, but Secrets Manager could not be reached in region <region>: <network error>`.
- A credentials file that lacks a key fails with
  `The credentials file "<path>" lacks: <keys>. It needs accessKeyId and secretAccessKey.`
- A JavaScript credentials file that does not run fails with the kind of the error and its line, never
  its text: `Cannot load the credentials file "<path>": SyntaxError at line <n>. Check its JavaScript.`
- A secret that holds valid JSON, but no object, names what it holds, such as
  `Secret "<name>" is not a JSON object of key/value pairs: it holds a JSON array`.
- The `updateSecret` function in Node stops before any AWS call on a value that JSON cannot hold, and
  names its path: `The value of "<path>" is NaN, which JSON cannot hold.` A `Map`, a `Set` and the other
  objects that JSON writes as `{}` stop too: `The value of "<path>" is a Map, which JSON cannot hold.`
  The `updateSecret` task gets the values after Cypress turned them into JSON in the browser, as in
  2.3.4: `NaN` arrives as `null`, and a `Map` or a `Set` as `{}`.

## Types

`index.d.ts` now declares what the plugin exports, and it is stricter. JavaScript users are not affected.
In a TypeScript config:

- `AWS_SSO_STRATEGY` takes one of the five strategy names, not any string. Cast a strategy that comes
  from a `string` to the exported type: `AWS_SSO_STRATEGY: process.env.AWS_SSO_STRATEGY as AwsSsoStrategy`.
- When you pass an object literal, a value that `getSecretFromAWS` returns has the type `unknown`, not
  `any`. Convert it before you use it, for example `String(env.API_TOKEN)`. When you pass `config.env`,
  the values stay `any`.
- The six functions that 2.x declared but never exported, such as `createFilePath`, are gone.

## Behaviour changes from the review

3.0.0 also holds the fixes of a full review of 2.3.4. The [changelog](CHANGELOG.md) lists them
all. These ones can change what you see:

- **A secret named by full ARN** gets the local copy file of the name in the ARN, with its random
  suffix: `arn:aws:secretsmanager:<region>:<account>:secret:my-team/e2e-AbCdEf` gives
  `my-team/e2e-AbCdEf.json`. So the secrets of one name in two AWS accounts or two regions keep two
  copies. 2.x cut the name at its first hyphen, so two secrets could share one file. For a name with a
  hyphen, the first run downloads the secret again into the new file: delete the old file. 3.0.3 used
  the file of the name, `my-team/e2e.json`, for a full ARN: delete that file too.
- **Both config names set.** When `config.env` holds `AWS_SECRET_MANAGER_CONFIG` and the old
  `awsSecretsManagerConfig`, the new name wins. 2.3.4 used the old name, and no version warns. Keep one
  of them.
- **A plaintext secret**, or a JSON value that is not an object, fails with a clear error. The
  message never quotes the value.
- **Silent mode** (`ENV_LOG_MODE=silent`) also hides the progress lines.
- **The log lines** go to the same streams as in 2.x: the progress and status lines to stdout, the
  warnings and errors to stderr. 3.0.0 sent every line to stderr, and 3.0.1 goes back to the 2.x
  streams.
- **The local copy** is owner-only: the file gets mode 0600, and a folder that the plugin creates gets
  0700. A secret name cannot place it outside `AWS_SECRETS_LOCAL_DIR`. A copy that 2.x wrote becomes
  owner-only at its next read.

# Coming from 1.x

Version 2.0.0 changed two things. Make these changes first, then follow the steps above.

**The configuration moved into `env`.** Put `AWS_SECRET_MANAGER_CONFIG` in `config.env`, not directly
in `config`. The old name `awsSecretsManagerConfig` still works.

**The import changed.** In `setupNodeEvents`, import the function by name, and assign its result to
`config.env`:

```js
const { getSecretFromAWS } = require('cypress-aws-secrets-manager')
config.env = await getSecretFromAWS(config.env, __dirname)
```

The 1.x form no longer works:

```js
const getSecretFromAWS = require('cypress-aws-secrets-manager')
await getSecretFromAWS(on, config, __dirname)
```
