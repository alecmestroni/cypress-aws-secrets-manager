# Migrating from 2.x to 3.0.0

Version 3.0.0 splits the plugin into four packages. The AWS logic moves to
[`aws-secrets-manager-core`](packages/core/README.md), and
[`cypress-aws-secrets-manager`](packages/cypress/README.md) becomes a thin Cypress adapter over it.
Two new packages bring the same secrets to [Mocha](packages/mocha/README.md) and
[Playwright](packages/playwright/README.md). The core and the two new wrappers start at 1.0.0, and
each package has its own version number from now on.

For a Cypress user, the upgrade takes three steps:

1. Use Node 20 or later.
2. Update the plugin: `npm install --save-dev cypress-aws-secrets-manager@3`.
3. If you use the login scripts, replace your `aws_authenticate.sh`. See [Login scripts](#login-scripts).

`cypress.config.js`, `getSecretFromAWS`, `updateSecret`, the `updateSecret` task, the types and every
environment variable stay the same.

## Node 20

3.0.0 needs an AWS SDK release that supports Node 20 and later. On an older Node, npm prints an
engine warning, and the SDK can fail at run time.

## Login scripts

Up to 2.3.4, `aws_authenticate.sh` downloaded its login script (`aws_sso.sh` or
`aws_assume_role.sh`) from the `main` branch of this repository at every run. Whatever the branch
held at that moment then ran with your AWS credentials.

From 3.0.0, the login scripts ship in the npm package `aws-secrets-manager-core`. Your
`aws_authenticate.sh` holds only your settings, and it runs the login script of the installed
package. `npm update` brings the fixes, in a version that you can review and pin.

**An old copy stops.** The files that old copies download now print these lines and exit with code 1,
so your tests do not start without a login:

```text
❌ This aws_authenticate.sh downloads its login script from GitHub at every run. cypress-aws-secrets-manager 3.0.0 no longer supports that.
   Replace it with the 3.0.0 version: it runs the login script of the npm package aws-secrets-manager-core.
   Steps: https://github.com/alecmestroni/cypress-aws-secrets-manager/blob/main/MIGRATION.md#login-scripts
```

This happens also if you stay on 2.x, because the old file downloads from `main`, not from the
package that you installed.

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
4. Delete the `aws_sso.sh` or `aws_assume_role.sh` that the old file downloaded next to itself.
   Nothing uses it any more.
5. Run your usual command, for example `npm run cy:open`. Your `package.json` scripts do not change.

The new file uses Node to find the installed package, so Node must be on `PATH`. It finds the
package from its own folder upwards, so the file can stay in a subfolder of your project. With pnpm,
it finds the core through the plugin, so you do not need a direct dependency. Yarn Plug'n'Play is
not tested.

## Changed messages

If a script or a test of yours matches the text that the plugin prints, check these changes:

- An error no longer starts with `Error: `. An AWS error keeps its name, for example
  `ResourceNotFoundException: Secrets Manager can't find the specified secret.`
- A strategy without the option it needs says so: `The 'profile' strategy needs the 'profile' option`
  and `The 'credentials' strategy needs the 'pathToCredentials' option`.
- An unknown `AWS_SSO_STRATEGY` fails before any AWS call:
  `Invalid strategy "<value>". Use one of: profile, default, unset, credentials, multi.`
- A missing local copy prints one line, `Local copy not found: fetching the secret from AWS Secrets Manager.`,
  then fetches the secret.
- An error about the local copy names the file: `Cannot read the local copy "<path>"`,
  `The local copy "<path>" is not valid JSON`, or
  `The local copy "<path>" must hold a JSON object of key/value pairs`.
- The update log no longer prints `kmsKeyId: undefined` when you do not set a KMS key.
- When every `multi` attempt fails, the error lists the reason of each attempt.

## Behaviour changes from the review

3.0.0 also holds the fixes of a full review of 2.3.4. The [changelog](CHANGELOG.md) lists them
all. These ones can change what you see:

- **A secret named by ARN** gets a new local copy file name, because the name now keeps the random
  suffix of the ARN. The first run downloads the secret again into the new file. Delete the old file.
- **A plaintext secret**, or a JSON value that is not an object, fails with a clear error. The
  message never quotes the value.
- **Silent mode** (`ENV_LOG_MODE=silent`) also hides the progress lines.
- **The local copy** is owner-only (file 0600, folder 0700), and a secret name cannot place it
  outside `AWS_SECRETS_LOCAL_DIR`.
