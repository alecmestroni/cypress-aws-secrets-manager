# Handle AWS Secrets easily with Cypress

Managing secrets securely and efficiently is crucial for any application. This plugin integrates AWS Secrets Manager into your Cypress tests, ensuring that sensitive data like API keys, passwords, and tokens remain secure during testing. It allows for secure loading and updating of secrets directly from your tests.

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

## Table of Contents

- [Upgrading to Version 3](#upgrading-to-version-3)
- [Main Changes From V1](#main-changes-from-v1)
  - [Library Import in `setupNodeEvents`](#library-import-in-setupnodeevents)
  - [Storing `AWS_SECRET_MANAGER_CONFIG`](#storing-aws_secret_manager_config)
- [Installation](#installation)
- [Cypress compatibility](#cypress-compatibility)
- [Prerequisites](#prerequisites)
- [Configuration](#configuration)
  - [Code in cypress.config.js](#code-in-cypressconfigjs)
- [Reading secrets in your tests](#reading-secrets-in-your-tests)
- [Functions](#functions)
  - [getSecretFromAWS](#getsecretfromaws)
  - [updateSecret](#updatesecret)
- [Environment variables](#environment-variables)
  - [Define AWS_SECRET_MANAGER_CONFIG object](#define-aws_secret_manager_config-object)
  - [AWS Login Strategies](#aws-login-strategies)
  - [Log Mode (`ENV_LOG_MODE`)](#log-mode-env_log_mode)
- [Pass your AWS configuration to cypress](#pass-your-aws-configuration-to-cypress)
- [Running on CI](#running-on-ci)
  - [Overwriting variables](#overriding-environment-variables-in-ci-or-local-setup)
  - [Importing Secrets from local file](#importing-secrets-from-a-local-file)
- [Results](#results)
- [Best Practices for AWS Login](#best-practices-for-aws-login)
  - [AWS SSO](#aws-sso-single-sign-on)
  - [AWS IAM](#aws-iam-assume-role)
- [THE JOB IS DONE](#the-job-is-done)

## Upgrading to Version 3

Version 3 moves the AWS logic into [`aws-secrets-manager-core`](https://www.npmjs.com/package/aws-secrets-manager-core), which this plugin installs for you. Your `cypress.config.js`, the functions, the `updateSecret` task and the environment variables stay the same. Two things change:

- Node 22 or later.
- The login scripts ship in `aws-secrets-manager-core`, and `aws_authenticate.sh` no longer downloads its login script. A copy of `aws_authenticate.sh` made up to 2.3.4 stops with the migration steps when bash runs it.

Read [MIGRATION.md](https://github.com/alecmestroni/cypress-aws-secrets-manager/blob/main/MIGRATION.md) for the steps, and the [changelog](https://github.com/alecmestroni/cypress-aws-secrets-manager/blob/main/CHANGELOG.md) for the fixes. The same secrets are now also available for [Mocha](https://www.npmjs.com/package/mocha-aws-secrets-manager) and [Playwright](https://www.npmjs.com/package/playwright-aws-secrets-manager).

## Installation

```shell
$ npm install cypress-aws-secrets-manager --save-dev
```

## Cypress compatibility

The plugin runs entirely in Node (inside `setupNodeEvents`) and merges the secrets into `config.env`, so the same version works with every Cypress release, including Cypress 16. No change is needed in `cypress.config.js`.

What depends on your Cypress version is only how the secrets are read inside the tests:

| Cypress    | Read the secrets in your tests with                                    |
| ---------- | ---------------------------------------------------------------------- |
| >= 15.10.0 | `cy.env()` (recommended, the only option from Cypress 16)              |
| < 15.10.0  | `Cypress.env()` (deprecated in Cypress 15.10.0, removed in Cypress 16) |

The plugin is tested against Cypress 15.10.0 (the first release with `cy.env()`) and 15.21.2, and a CI job follows the latest Cypress release. Before the 3.0.0 release, the end-to-end test also passed on Cypress 13.17.0, 14.5.4 and 16.4.0. See [Reading secrets in your tests](#reading-secrets-in-your-tests).

## Prerequisites

- Node 22 or later.
- AWS CLI [Install/Update](https://docs.aws.amazon.com/cli/latest/userguide/getting-started-install.html)
- A user to SSO via [AWS Identity and Access Management](https://docs.aws.amazon.com/iam/).

## Configuration

### Code in cypress.config.js

In your `cypress.config.js` file:

```javascript
// cypress.config.js
module.exports = defineConfig({
  e2e: {
    async setupNodeEvents(on, config) {
      const { getSecretFromAWS } = require("cypress-aws-secrets-manager")
      config.env = await getSecretFromAWS(config.env, __dirname)
      require("cypress-aws-secrets-manager/tasks")(on, config)
      return config
    },
  },
})
```

## Reading secrets in your tests

The secrets loaded from AWS Secrets Manager are merged into the Cypress `env` configuration. Read them with the asynchronous [`cy.env()`](https://docs.cypress.io/api/commands/env) command (Cypress 15.10.0 or later): the values stay in the Node process until a test asks for them and only the key names are printed in the Command Log.

```javascript
// inside a spec file (e.g. spec.cy.js)
cy.env(["username", "password"]).then(({ username, password }) => {
  cy.get("#username").type(username)
  cy.get("#password").type(password, { log: false })
})
```

`Cypress.env()` is deprecated since Cypress 15.10.0 and has been **removed in Cypress 16**, migrate your tests as follows:

```javascript
// Before (deprecated, synchronous, the secret is surfaced in the browser)
const token = Cypress.env("mySecret")

// After (Cypress 15.10.0 and later, asynchronous, the secret stays in Node)
cy.env(["mySecret"]).then(({ mySecret }) => {
  // use the secret here
})
```

A few things to keep in mind:

- Do **not** copy the secrets into the `expose` configuration: `Cypress.expose()` is meant for non-sensitive values only and makes them available in the browser.
- `AWS_SSO_STRATEGY`, `AWS_SECRET_MANAGER_CONFIG`, `AWS_SECRETS_LOCAL_DIR` and `ENV_LOG_MODE` are read by the plugin from `env`, keep them there (and keep passing overrides with `-e` / `--env`).
- On Cypress 15.10.0 - 15.x you can set `allowCypressEnv: false` in your Cypress configuration to make sure no test still reads the secrets through `Cypress.env()` (the option no longer exists in Cypress 16, where `Cypress.env()` is already removed).
- On Cypress versions older than 15.10.0 `cy.env()` is not available, keep using `Cypress.env("mySecret")`.

See the official [migration guide](https://on.cypress.io/cypress-env-migration) for the full rationale.

## Functions

### getSecretFromAWS

```javascript
getSecretFromAWS(config.env, __dirname)
```

The `getSecretFromAWS` function allows you to update your environment variables by adding secrets stored in AWS Secrets Manager. This function merges existing environment variables with new secrets from AWS Secrets Manager. The merged secrets are then read in your tests with `cy.env()` (see [Reading secrets in your tests](#reading-secrets-in-your-tests)).

#### getSecretFromAWS Usage

```javascript
// cypress.config.js
module.exports = defineConfig({
  e2e: {
    async setupNodeEvents(on, config) {
      const { getSecretFromAWS } = require("cypress-aws-secrets-manager")
      config.env = await getSecretFromAWS(config.env, __dirname)
      return config
    },
  },
})
```

### updateSecret

```javascript
cy.task("updateSecret", secretValue)
```

The `updateSecret` task allows you to update secrets stored in AWS Secrets Manager. This function merges existing secrets with new values and updates the secret in AWS Secrets Manager.

**Features**

- **Adding Secrets**: Introduce a new key-value pair (e.g., [here](#adding-secrets-example))
- **Updating Secrets**: Change the value of an existing key (e.g., [here](#updating-secrets-example)).

**secretValue**
Must be an object containing the new secretString for the secretKey to update & to merge with the existing ones.

**Returns**:
A promise that resolves with the AWS Secrets Manager response if the secret is updated successfully, or rejects with an error if the update fails.

When `AWS_SECRETS_LOCAL_DIR` is set, the local copy is updated too, so the next run does not load the old values.

The task resolves its paths, such as the local copy folder and `pathToCredentials`, from the folder of the config file: the `__dirname` that the setup above passes to `getSecretFromAWS`. If you pass another folder to `getSecretFromAWS`, pass the same one to the task: `require("cypress-aws-secrets-manager/tasks")(on, config, folder)`.

The same function is available in Node, outside a Cypress task:

```javascript
const { updateSecret } = require("cypress-aws-secrets-manager")
await updateSecret(config.env, { secretKey: "secretString" }, __dirname)
```

#### updateSecret Usage

```javascript
// cypress.config.js
module.exports = defineConfig({
  e2e: {
    async setupNodeEvents(on, config) {
      require("cypress-aws-secrets-manager/tasks")(on, config)
      return config
    },
  },
})

// inside a spec file (e.g. spec.cy.js)
const secretValue = { secretKey: "secretString" }
cy.task("updateSecret", secretValue).then((result) => {
  cy.log(JSON.stringify(result))
})
```

## Environment variables

Environment variables should be easily modifiable from the command line (see [here](#overriding-environment-variables-in-ci-or-local-setup)), whereas the other configurations should not.

| Parameter                 | Mandatory | Notes                                                                                                                                  | Default |
| ------------------------- | --------- | -------------------------------------------------------------------------------------------------------------------------------------- | ------- |
| AWS_SSO_STRATEGY          | FALSE     | A string that defines the AWS login strategy (see [here](#aws-login-strategies) for details)                                           | `multi` |
| AWS_SECRET_MANAGER_CONFIG | TRUE      | An object that contains the essential configuration parameters (see [here](#define-aws_secret_manager_config-object) for details)      | —       |
| AWS_SECRETS_LOCAL_DIR     | FALSE     | Directory where secrets are saved locally, relative to the folder of `cypress.config.js` or absolute. If not specified, secrets are not saved. | —       |
| **ENV_LOG_MODE**          | FALSE     | When set to `'silent'`, restricts plugin log output to only key status messages (see [Silent mode](#silent-mode-env_log_mode-silent)). | `''`    |

### Define AWS_SECRET_MANAGER_CONFIG object

The secret must be a JSON object of key/value pairs, the Secrets Manager "key/value" type. A plaintext or binary secret is refused, and its value is never printed.

The main object required by this library is `AWS_SECRET_MANAGER_CONFIG`, which contains the following parameters:

```json
{
  "AWS_SECRET_MANAGER_CONFIG": {
    "secretName": "AWS_SECRET_NAME",
    "profile": "AWS_PROFILE_NAME",
    "region": "AWS_REGION",
    "kmsKeyId": "AWS_SECRET_KMS_KEY",
    "pathToCredentials": "PATH_TO_AWS_CREDENTIALS.JSON"
  }
}
```

| Parameter           | Required                                                      | Description                                                                | Default                            |
| ------------------- | ------------------------------------------------------------- | -------------------------------------------------------------------------- | ---------------------------------- |
| `secretName`        | ✅ Yes                                                        | AWS secret name                                                            | —                                  |
| `region`            | ✅ Yes                                                        | AWS Secrets Manager region                                                 | —                                  |
| `profile`           | ❌ No                                                         | AWS SSO profile name, needed by the `profile` strategy                     | —                                  |
| `kmsKeyId`          | Required only when updating a secret from another AWS account | AWS KMS key ID used for secret encryption                                  | —                                  |
| `pathToCredentials` | ❌ No                                                         | Path to the credentials JSON file used by the `credentials` strategy, relative to the folder of `cypress.config.js` or absolute. Keep it outside your repository. | — |

### AWS Login Strategies

The next configurations are external to the `AWS_SECRET_MANAGER_CONFIG` because they can vary for the same project when executed locally and on CI. The variables within `AWS_SECRET_MANAGER_CONFIG` are more dependent on the execution environment.

- If `profile` is set, the plugin will use the profile name specified inside the `AWS_SECRET_MANAGER_CONFIG`. The `profile` strategy fails without it. The `multi` strategy then goes on to the profile named `default`.
- **AWS_SSO_STRATEGY**: `'profile'|'default'|'credentials'|'unset'|'multi'`
  - If `default` will use the default sso config.
  - If `credentials` will log with the AWS credentials in the file at `pathToCredentials`: **accessKeyId** and **secretAccessKey**, plus **sessionToken** for temporary credentials.
  - If `unset` will log with the default AWS credential chain of the SDK, for example the **AWS_ACCESS_KEY_ID**, **AWS_SECRET_ACCESS_KEY** and **AWS_SESSION_TOKEN** environment variables.
  - If `multi` will try with every strategy, fails only after trying them all.

| AWS_SSO_STRATEGY | AWS Auth Type |
| ---------------- | ------------- |
| profile          | AWS SSO       |
| default          | AWS SSO       |
| credentials      | AWS IAM       |
| unset            | AWS IAM       |
| multi            | Mixed         |

#### Credential File example

This credential file is used with the AWS IAM strategy. It is optional. `sessionToken` is needed only for temporary credentials: a long-term IAM user key has none.

```json
// pathToCredentials.json
{
  "accessKeyId": "XXXXXX",
  "secretAccessKey": "XXXXXX",
  "sessionToken": "XXXXXX"
}
```

### Log Mode (`ENV_LOG_MODE`)

By default, the plugin emits detailed logs for each step (login attempts, secret extraction, etc.). If you want to restrict log verbosity, set the environment variable:

```bash
npx cypress run -e ENV_LOG_MODE=silent
```

- **silent**: Only key status messages are logged, omitting detailed steps and AWS SDK messages.

See [Silent mode](#silent-mode-env_log_mode-silent) in the **Results** section for examples.

## Pass your AWS configuration to cypress

After defining your strategy and your `AWS_SECRET_MANAGER_CONFIG`, you can import this configuration into Cypress in two ways.

### "Easy" way with [cypress-env](https://www.npmjs.com/package/cypress-env) plugin

**IMPORTANT**: Import `cypress-env` before `cypress-aws-secrets-manager`

```javascript
// cypress.config.js
module.exports = defineConfig({
  e2e: {
    async setupNodeEvents(on, config) {
      const { setCypressEnv } = require("cypress-env")
      config = await setCypressEnv(config, __dirname)
      const { getSecretFromAWS } = require("cypress-aws-secrets-manager")
      config.env = await getSecretFromAWS(config.env, __dirname)
      require("cypress-aws-secrets-manager/tasks")(on, config)
      return config
    },
  },
})
```

**PRO**: Zero code for environment injection
**CON**: Requires `cypress-env` plugin

Your `environment.json` will look like:

```json
// environment.json
{
  "baseUrl": "https://www.google.com",
  "env": {
    "var1": "value1",
    "var2": "value2",
    "var3": "value3",
    "AWS_SSO_STRATEGY": "strategy_type",
    "AWS_SECRET_MANAGER_CONFIG": {
      "secretName": "AWS_SECRET_NAME",
      "profile": "AWS_PROFILE_NAME",
      "region": "AWS_REGION",
      "kmsKeyId": "AWS_SECRET_KMS_KEY",
      "pathToCredentials": "PATH_TO_AWS_CREDENTIALS.JSON"
    }
  }
}
```

### "Complex" way inside cypress.config.js

**PRO**: No additional plugin needed
**CON**: Requires a bit more code

```javascript
// cypress.config.js
module.exports = defineConfig({
  e2e: {
    async setupNodeEvents(on, config) {
      const { getSecretFromAWS } = require("cypress-aws-secrets-manager")
      config.env = await getSecretFromAWS(config.env, __dirname)
      return config
    },
  },
  env: {
    AWS_SSO_STRATEGY: "strategy_type",
    AWS_SECRET_MANAGER_CONFIG: {
      secretName: "AWS_SECRET_NAME",
      profile: "AWS_PROFILE_NAME",
      region: "AWS_REGION",
      kmsKeyId: "AWS_SECRET_KMS_KEY",
      pathToCredentials: "PATH_TO_AWS_CREDENTIALS.JSON",
    },
  },
})
```

## Running on CI

### Overriding environment variables in CI or local setup

In certain cases, you may need to override specific environment variables like `AWS_SSO_STRATEGY` or `AWS_SECRETS_LOCAL_DIR` that are pre-configured in your `cypress.config.env`. This is particularly useful when running tests in different environments (e.g., local development vs CI) where different AWS configurations are required.

To override these variables when running Cypress, use the following command:

```shell
npx cypress run -e AWS_SSO_STRATEGY=$NEW_AWS_SSO_STRATEGY,AWS_SECRETS_LOCAL_DIR=$CUSTOM_SECRETS_DIR
```

- **$NEW_AWS_SSO_STRATEGY**: The new value for the AWS SSO strategy that overrides the default strategy configured in your project.
- **$CUSTOM_SECRETS_DIR**: The directory where you want to store or retrieve AWS secrets locally for reuse across multiple test sessions.

This allows for flexible configuration across different environments, ensuring that secrets and authentication strategies are handled correctly depending on where the tests are executed (e.g., in a CI pipeline or on a developer's machine).

### Importing Secrets from a Local File

I understand that allowing users to load secrets from a local file might seem counterintuitive. However, this approach becomes necessary especially when using a cloud provider like AWS, in scenarios involving assume-role chains that are limited to an hour in duration.

When conducting sequential tests, particularly with tools like Cypress that restart and reload environment variables for each new session, obtaining AWS secrets after the initial hour can be cumbersome. This can interrupt testing workflows, especially when secrets are needed across multiple sessions.
To mitigate this issue, I’ve added the option for users to specify a **AWS_SECRETS_LOCAL_DIR** variable.

If **AWS_SECRETS_LOCAL_DIR** is specified and the temporary file doesn't exist, the plugin will retrieve the secrets during the first session and store them locally. These stored secrets will then be reused in subsequent sessions, eliminating the need to continuously fetch them from AWS after the role chain expires.Every secrets will be saved in a JSON file named by the secret name.

This solution simplifies running multiple test sequences without worrying about refreshing the role or secret access within the limited session time frame.

The local files hold your secrets in clear text:

- They are written readable by your user only: mode `0600`, and `0700` for a folder that the plugin creates. A folder that exists keeps its mode.
- Add the folder to your `.gitignore`, or set an absolute `AWS_SECRETS_LOCAL_DIR` outside the repository.
- When `secretName` is a full ARN, the file is named after the secret name with its random suffix, for example `my-secret-AbCdEf.json`.

See [here](#overwrite-environment-variables-when-running-on-a-different-machine-or-on-ci) to understand how to use different behavior on CI.

```json
// environment.json
{
  "baseUrl": "https://www.google.com",
  "env": {
    "AWS_SSO_STRATEGY": "strategy_type",
    "AWS_SECRETS_LOCAL_DIR": "aws_secrets_folder",
    "AWS_SECRET_MANAGER_CONFIG": {
      "secretName": "AWS_SECRET_NAME",
      "profile": "AWS_PROFILE_NAME",
      "region": "AWS_REGION",
      "kmsKeyId": "AWS_SECRET_KMS_KEY",
      "pathToCredentials": "PATH_TO_AWS_CREDENTIALS.JSON"
    }
  }
}
```

## Results

The plugin writes these lines to stderr.

### Correct configuration

```shell
====================================================================================================

Starting plugin: cypress-aws-secrets-manager

AWS SSO strategy: "profile"

1st attempt: Trying to retrieve secrets using profile: "AWS_PROFILE_NAME"

√ AWS SDK credentials are set up correctly!

Extracting secret from: "AWS Secrets Manager"

secrets: {
 "username": "*****",
 "password": "*****"
}

√ Secret loaded correctly from: < AWS_SECRET_NAME >
```

---

### Silent mode (`ENV_LOG_MODE: 'silent'`)

When you set `ENV_LOG_MODE: 'silent'`, the plugin omits detailed steps and intermediate AWS SDK messages:

```shell
====================================================================================================

Starting plugin: cypress-aws-secrets-manager

√ Secret loaded correctly from: < AWS_SECRET_NAME >
```

---

### Missing configuration

**Description**
Cypress started without plugin configurations

```shell
====================================================================================================

Starting plugin: cypress-aws-secrets-manager

⚠️  Missing awsSecretsManagerConfig in env variables. Continuing without secrets!
```

---

### Wrong configuration

**Description**
`secretName` & `region` are mandatory

```shell
====================================================================================================

Starting plugin: cypress-aws-secrets-manager

ConfigurationError!
The object MUST contain these mandatory properties: secretName,region

Passed keys: ["profile"]

Missing: [
 "secretName",
 "region"
]

⚠️  Incorrect plugin configuration!
ERROR: The object MUST contain these mandatory properties: secretName,region

====================================================================================================
```

### Wrong credentials

**Description**
Your credentials are invalid. The `multi` strategy tries four ways to log in, and the error lists the reason of each one.

```shell
====================================================================================================

Starting plugin: cypress-aws-secrets-manager

AWS SSO strategy: "multi"

1st attempt: Trying to retrieve secrets using profile: "AWS_PROFILE_NAME"
1st attempt FAILED with ERROR: Could not load credentials from any providers

2nd attempt: Trying to retrieve secrets using profile: "default"
2nd attempt FAILED with ERROR: Could not load credentials from any providers

3rd attempt: Trying to retrieve secrets using AWS credentials from environment variables
3rd attempt FAILED with ERROR: Could not load credentials from any providers

4th attempt: Trying to retrieve secrets using AWS credentials passed by user
4th attempt FAILED with ERROR: The 'credentials' strategy needs the 'pathToCredentials' option

⚠️  Incorrect plugin configuration!
ERROR: All login attempts have been exhausted. Unable to log in using any supported credential strategy.
profile: Could not load credentials from any providers
default: Could not load credentials from any providers
unset: Could not load credentials from any providers
credentials: The 'credentials' strategy needs the 'pathToCredentials' option

====================================================================================================
```

The plugin then prints the same reasons once more, and Cypress stops with the error.

---

## Best Practices for AWS Login

When working with AWS, particularly in environments like development and testing, it's essential to ensure that you have authenticated access to your AWS account. Below are some best practices for managing AWS logins effectively, using either AWS SSO or Assume Role methods.

The login scripts ship in the npm package `aws-secrets-manager-core`, which this plugin installs. Each method has two scripts:

- `aws_authenticate.sh` holds your settings. Copy it into your project once, fill it in, and commit it.
- The login script stays in `node_modules`. Your `aws_authenticate.sh` runs the one of the installed package, so `npm update` brings its fixes. The login script is not downloaded at run time.

Node finds the installed package from the folder of your `aws_authenticate.sh`, so the file can stay in a subfolder of your project. Read the scripts before the first run, because they run with your AWS credentials. Run them with `bash`, not `sh`.

**Note**: **Make sure to add your specific credentials and configuration inside `aws_authenticate.sh`.**

**Note**: the `credentials` method of the assume-role script replaces the `[default]` profile of `~/.aws/credentials` and keeps your other profiles.

### AWS SSO (Single Sign-On)

If your organization uses AWS SSO, copy the settings file into your project:

```bash
cp node_modules/aws-secrets-manager-core/sh/sso/aws_authenticate.sh .
```

- [**aws_authenticate.sh**](https://github.com/alecmestroni/cypress-aws-secrets-manager/blob/main/packages/core/sh/sso/aws_authenticate.sh) sets `AWS_PROFILE_<ENV>` and `ACCOUNT_ID_<ENV>` for each environment, and starts the installed `aws_sso.sh`.
- [**aws_sso.sh**](https://github.com/alecmestroni/cypress-aws-secrets-manager/blob/main/packages/core/sh/sso/aws_sso.sh) checks your AWS SSO session, and logs you in if it expired.

### AWS IAM (Assume Role)

For users and applications that need to assume roles to access specific AWS resources, copy this settings file instead:

```bash
cp node_modules/aws-secrets-manager-core/sh/assume_role/aws_authenticate.sh .
```

- [**aws_authenticate.sh**](https://github.com/alecmestroni/cypress-aws-secrets-manager/blob/main/packages/core/sh/assume_role/aws_authenticate.sh) sets the role, the profiles and the accounts, and starts the installed `aws_assume_role.sh`.
- [**aws_assume_role.sh**](https://github.com/alecmestroni/cypress-aws-secrets-manager/blob/main/packages/core/sh/assume_role/aws_assume_role.sh) verifies your role assumption, and logs you in if needed.

A copy of `aws_authenticate.sh` made up to version 2.3.4 downloads its login script from GitHub at every run. Such a copy now stops and prints the migration steps when bash runs it: see [MIGRATION.md](https://github.com/alecmestroni/cypress-aws-secrets-manager/blob/main/MIGRATION.md#login-scripts).

### Integrating with `package.json`

To streamline your workflow, you can create scripts in your `package.json` file that automate the login and application startup processes. Here’s how to do it:

1. Open your `package.json` file.
2. Add the following scripts:

```json
// package.json
{
  "scripts": {
    "cy:open": "bash aws_authenticate.sh $ENV \"npx cypress open\"",
    "cy:run": "bash aws_authenticate.sh $ENV \"npx cypress run\""
  }
}
```

### Running Your Scripts

With the scripts in place, you can easily open Cypress and authenticate with AWS in one command. To do this, simply run:

```bash
npm run cy:open
```

### Main Changes from V1

#### Storing `AWS_SECRET_MANAGER_CONFIG`

The `AWS_SECRET_MANAGER_CONFIG` should now be stored as a Cypress environment variable inside `config.env` instead of directly in `config`. Additionally, its name has changed from `awsSecretsManagerConfig` to `AWS_SECRET_MANAGER_CONFIG` (the old name still works).

#### Library Import in `setupNodeEvents`

The library should now be imported and used as follows:

```javascript
const { getSecretFromAWS } = require("cypress-aws-secrets-manager")
config.env = await getSecretFromAWS(config.env, __dirname)
```

Old method:

```javascript
const getSecretFromAWS = require("cypress-aws-secrets-manager")
await getSecretFromAWS(on, config, __dirname)
```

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
