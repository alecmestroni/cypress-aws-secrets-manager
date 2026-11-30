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
  - `loadSync()` loads the secret in a child process and waits for it, so a config file can read the
    secret on its next line, as with dotenv.
  - A child process reuses the secret that its parent loaded for the same name and region, so a
    worker makes no AWS call. `AWS_SECRETS_SOURCE` names that secret.
  - The configuration file can sit in a parent folder, up to the repository root. Outside a
    repository, the search stops at the nearest folder with `package.json`.
  - `publishToEnv()` puts each value in `process.env` as text: a number or a boolean gives its text,
    an object or an array its JSON, as `jq tostring` does. It skips a key that makes Node, npm, bash,
    git or the system loader run code, such as `NODE_OPTIONS`, `NPM_CONFIG_*`, `BASH_ENV`,
    `BASH_FUNC_*`, `GIT_CONFIG_*` or `GIT_EDITOR`, unless `allowUnsafeKeys` lists it. Other
    programs read other names: the README says who may write the secret.
  - The log lines go to stderr, so a JSON reporter on stdout stays valid.
- [`mocha-aws-secrets-manager`](packages/mocha/README.md): one line at the top of `.mocharc.js`, or
  `--require mocha-aws-secrets-manager/register`, loads the secret before Mocha loads a test file. A
  test file can read `process.env` at its top level, also in serial mode.
- [`playwright-aws-secrets-manager`](packages/playwright/README.md): one import at the top of
  `playwright.config` loads the secret before the rest of the config runs. A `globalSetup` is the
  other way, and a worker-scoped `secrets` fixture hands the secret to the tests.
- Every package has a complete README of its own: the setup, the options, the login, the local copy,
  CI, the output and the errors. The core README also documents its direct use and every export. The
  1.x notes moved from the Cypress README to [MIGRATION.md](MIGRATION.md#coming-from-1x).

### Breaking changes for 2.x users

- Node 22 or later. Node 20 reached its end of life in April 2026, and the AWS SDK releases published after the first week of January 2027 need Node 22.
- The login scripts ship in `aws-secrets-manager-core`. `aws_authenticate.sh` runs the login script
  of the installed package, and no longer downloads it. Copies made up to 2.3.4 stop with the
  migration steps when bash runs them. See [Login scripts](MIGRATION.md#login-scripts).
- Some messages change. See [Changed messages](MIGRATION.md#changed-messages).
- The log lines go to stderr, not stdout.
- The TypeScript types are stricter. See [Types](MIGRATION.md#types).
- An unknown strategy fails before any AWS call.
- A plaintext or binary secret fails with a clear error.
- The local copy of a secret named by ARN gets a new file name.
- The Cypress plugin no longer ships `src/config.js`, `src/logger.js` and `src/utils.js`: their code
  moved to the core. Require only the package and `cypress-aws-secrets-manager/tasks`.

### Security

- Secret values no longer reach the logs. A `JSON.parse` error quotes its input, so a plaintext
  secret or a malformed local copy printed its own value. A credentials file that failed validation
  printed every value.
- The local copy is owner-only: the file gets mode 0600, and a folder that the package creates gets
  0700. A copy that 2.x wrote readable by other users becomes owner-only at its next read, and before
  `updateSecret` writes the new values into it. A secret name cannot place it outside
  `AWS_SECRETS_LOCAL_DIR`.
- `aws_authenticate.sh` no longer downloads its login script from `main` at every run.
- `aws_assume_role.sh` no longer passes the environment name from the command line to `eval`. Both
  login scripts accept only letters, digits and `_` in the name, so a name cannot run a command.
- `aws_assume_role.sh` no longer runs downloaded installer scripts. It ran the NVM installer of the
  moving `master` branch before it asked, and offered the installer of Homebrew. An old Node.js now
  gives a warning, and the script says where to get Homebrew.
- `aws_assume_role.sh` no longer adds a line to `~/.bashrc` at each run, and no longer reads the file:
  it adds `/usr/local/bin` to its own `PATH` only. On WSL, it asks before it installs `wslu`, runs no
  `apt-get autoremove`, and adds the `BROWSER` line once.
- The AWS SDK floor moves from `^3.637.0` to `^3.1178.0`. The old lock held fast-xml-parser 4.4.1,
  which has a critical advisory.
- CI: the token is read-only by default, the actions are pinned to a commit SHA, and the publish job
  installs nothing.

### Fixes

- `updateSecret` always failed with the default strategy `multi`, and failed with `credentials`. It
  also left the local copy stale, and the local copy wins over AWS on the next run. The task now
  updates the copy in the folder of the config file, the folder that the README passes to
  `getSecretFromAWS`, also when `--config-file` puts the file in a subfolder. A third argument of the
  task names another folder.
- The package entry did not export `updateSecret`, although the README and `index.d.ts` document it.
- Two ARNs with dashes in the name shared one local file, so a secret could load the values of
  another.
- The `default` strategy overwrote the `profile` of the caller's config.
- The `credentials` strategy refused long-term IAM keys (no `sessionToken`), and `require()` kept the
  first version of the file. It now reads the file again at each call: JSON, CommonJS, also through a
  symlink, and an ES module.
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
- The `credentials` method of `aws_assume_role.sh` rewrote `~/.aws/credentials` with `[default]` only,
  and failed when `~/.aws` did not exist. It now replaces only `[default]`, keeps the other profiles,
  creates the folder, and keeps the file owner-only.
- `aws_assume_role.sh` saw that the AWS CLI could not open a browser only in `eu-west-1`. It now sees
  it in every region, and for both login flows.
- `aws_assume_role.sh` pointed to a `config.example` file that does not exist. It now prints the
  `aws configure sso` command for the missing profile.
- The identifier check of `aws_assume_role.sh` refused a prefix in capital letters, such as the `XXX`
  of the template, and never accepted a saved identifier in suffix mode, so the script asked for it at
  each run. It also read a prefix as a pattern. It now compares text, in any case: a prefix at the
  start, a suffix at the end.
- `aws_assume_role.sh` asked for Node 20 and compared the versions as text. It now asks for Node 22,
  as the packages do, and compares the major number.
- `aws_assume_role.sh` checked the AWS profiles before its tools, so it never offered to install the
  AWS CLI, and on WSL it copied the AWS config of Windows after the check that needs it. It now
  checks the tools first, and finds the Windows user folder through Windows, not from the folder of
  the project.
- On WSL, when the browser did not open, `aws_assume_role.sh` started a second login while the first
  one waited. It now waits for the one login, and tells you to open the URL.
- `aws_assume_role.sh` split a role name or a session user with a space into more arguments, and
  wrote `aws_user_identifier.json` by hand, so a quote in the identifier broke the file. Each value
  is now one argument, and jq writes the file.
- jq installs with `apt-get` on a Linux without Homebrew.
- On Windows, the AWS CLI and a native `jq.exe` end their lines with CRLF. In Git Bash,
  `aws_assume_role.sh` then did not find a listed profile, and read the saved method as invalid: it
  reported success and ran the command without the assumed credentials. `aws_sso.sh` logged in at
  each run. Both scripts now drop the CR. A role step that cannot export the credentials now fails,
  and the script asks again for a saved method that is neither `credentials` nor `export`.
- `aws_assume_role.sh` compared the profile name as a pattern, so `team.dev` matched `team-dev`. It
  now compares text.
- The new templates also log in when `sh` starts them, as the 2.3.4 README showed: they start again
  with bash. With 2.3.4, dash (the `sh` of Debian, Ubuntu and WSL) ran the command of the SSO copy
  without a login, and stopped the assume-role copy with a syntax error. The assume-role script did
  not parse in the `sh` of macOS either.
- The `credentials` strategy could not read an ES module. It now reads the default export of an
  `.mjs` file, or of a `.js` file in a package with `"type": "module"`.

### Tests and CI

- Unit tests with AWS mocked, on Node 22 and 24. A job that does not block the release runs them on
  Windows.
- The login scripts run with stub `aws` and `curl` commands, including the 2.3.4 copies of
  `aws_authenticate.sh`. ShellCheck finds no unquoted expansion in them.
- Real `bash`, `sh`, `git` and `npm` processes inherit the published variables, and run no code that
  a value holds.
- The Cypress specs run on Cypress 15.10.0 and 15.21.2. A job that does not block the release runs
  the latest Cypress.
- An end-to-end job packs the tarballs and installs them in a fresh project for each runner, as a
  user does. The project reads a stub Secrets Manager, so no AWS account is needed. The Mocha and
  Playwright runs include a JSON reporter, whose stdout must stay valid JSON.
- A check stops CI when a lockfile would install one of our packages from a registry.
- The login templates of the packed core run with a stub AWS CLI that ends its lines with CRLF, and
  bash, `sh` and dash start them. Two jobs that do not block the release run them on Windows, in Git
  Bash and in WSL. The shell tests also pass with bash 3.2, the bash of macOS.
- Before the release, the end-to-end test also passed on Cypress 13.17.0, 14.5.4 and 16.4.0, Mocha
  10.0.0 and 11.8.0, Playwright 1.40.0, and Node 22.0.0.
- The publish job publishes the core first, and only the versions that npm does not have. It stops
  before the first publish when its npm is older than 11.5.1, which trusted publishing needs.
