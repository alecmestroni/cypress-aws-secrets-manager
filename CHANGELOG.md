# Changelog

Each package has its own version number. An entry names each package that it releases, with its
version.

## cypress-aws-secrets-manager 3.0.0, and the first release of the core and the wrappers

This release publishes `cypress-aws-secrets-manager` 3.0.0, and version 1.0.0 of three new
packages. [MIGRATION.md](MIGRATION.md) tells a 2.x user of the Cypress plugin what to do.

### New packages, at 1.0.0

- [`aws-secrets-manager-core`](packages/core/README.md): the AWS logic, for any test runner. It
  resolves the options, loads the secret with five credential strategies, keeps an owner-only local
  copy, updates the secret, and publishes the values to `process.env`. It loads the AWS SDK on the
  first call only. It also ships the login scripts.
- [`mocha-aws-secrets-manager`](packages/mocha/README.md): one
  `--require mocha-aws-secrets-manager/register` loads the secret once, before the parallel workers
  start.
- [`playwright-aws-secrets-manager`](packages/playwright/README.md): a `globalSetup` loads the secret
  once, and a worker-scoped `secrets` fixture hands it to the tests.

### Breaking changes for 2.x users

- Node 20 or later, because the AWS SDK floor moves to `^3.1178.0`.
- The login scripts ship in `aws-secrets-manager-core`. `aws_authenticate.sh` runs the login script
  of the installed package, and downloads nothing. Copies made up to 2.3.4 stop with the migration
  steps. See [Login scripts](MIGRATION.md#login-scripts).
- Some messages change. See [Changed messages](MIGRATION.md#changed-messages).
- An unknown strategy fails before any AWS call.
- A plaintext or binary secret fails with a clear error.
- The local copy of a secret named by ARN gets a new file name.

### Security

- Secret values no longer reach the logs. A `JSON.parse` error quotes its input, so a plaintext
  secret or a malformed local copy printed its own value. A credentials file that failed validation
  printed every value.
- The local copy is owner-only (file 0600, folder 0700). A secret name cannot place it outside
  `AWS_SECRETS_LOCAL_DIR`.
- `aws_authenticate.sh` no longer downloads its login script from `main` at every run.
- `aws_assume_role.sh` no longer passes the environment name from the command line to `eval`.
- The AWS SDK floor moves from `^3.637.0` to `^3.1178.0`. The old lock held fast-xml-parser 4.4.1,
  which has a critical advisory.
- CI: the token is read-only by default, the actions are pinned to a commit SHA, and the publish job
  installs nothing.

### Fixes

- `updateSecret` always failed with the default strategy `multi`, and failed with `credentials`. It
  also left the local copy stale, and the local copy wins over AWS on the next run.
- The package entry did not export `updateSecret`, although the README and `index.d.ts` document it.
- Two ARNs with dashes in the name shared one local file, so a secret could load the values of
  another.
- The `default` strategy overwrote the `profile` of the caller's config.
- The `credentials` strategy refused long-term IAM keys (no `sessionToken`), and `require()` kept the
  first version of the file.
- Absolute paths in `pathToCredentials` and `AWS_SECRETS_LOCAL_DIR` were joined to the project folder.
- `aws_sso.sh` ignored `AWS_PROFILE_<ENV>` and `ACCOUNT_ID_<ENV>`. It now uses them, and exports
  `AWS_PROFILE` for the command that follows.
- `aws_assume_role.sh` used `grep -P`, which macOS does not have, so its credentials check always
  failed there.
- `index.d.ts` declared six functions that the package does not export, and `tasks` had no types. The
  tarball shipped the GitHub workflow: a `files` list replaces `.npmignore`.
- A merge without a version bump failed the publish job. The job now publishes only a version that
  npm does not have.
- A missing local copy printed its warning after the AWS log lines. It now prints one line first.

### Known issue

- The `credentials` method of `aws_assume_role.sh` rewrites `~/.aws/credentials` with `[default]`
  only. Back the file up, or use the `export` method.

### Tests and CI

- Unit tests with AWS mocked, on Node 20, 22 and 24.
- The login scripts run with stub `aws` and `curl` commands, including the 2.3.4 copies of
  `aws_authenticate.sh`.
- The Cypress specs run on Cypress 15.10.0 and on the latest release.
- An end-to-end job packs the tarballs and installs them in a fresh project for each runner, as a
  user does. The project reads a stub Secrets Manager, so no AWS account is needed.
- A check stops CI when a lockfile would install one of our packages from a registry.
- The publish job publishes the core first, and only the versions that npm does not have.
