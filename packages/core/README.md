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

Node 20 or later.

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
| `pathToCredentials` | A JSON or JS file with `accessKeyId`, `secretAccessKey` and optionally `sessionToken`, for the `credentials` strategy. |
| `kmsKeyId` | Sent with `updateSecret` only. |
| `localDir` | The folder of the local copy. The local copy wins over AWS. |
| `baseDir` | The folder that relative paths start from. Default `process.cwd()`. |
| `silent` | Hides the progress lines. The status lines, warnings and errors still print. |
| `logger` | An object with `info`, `warn` and `error`, and optionally `log`. Default `console`. |

The local copy is owner-only: the file gets mode 0600, the folder 0700. A secret name cannot place
the file outside `localDir`. Add `localDir` to your `.gitignore`.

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

These functions do the work that every runner wrapper needs. None of them loads the AWS SDK.

- `resolveOptions(options, { env })` merges, lowest first, the first file found in `baseDir` from
  `aws-secrets.config.js`, `.cjs`, `.mjs` and `.json`, then `options`, then the environment. The
  variables are `AWS_SECRETS_NAME`, `AWS_SECRETS_REGION`, `AWS_SECRETS_PROFILE`, `AWS_SSO_STRATEGY`
  and `AWS_SECRETS_LOCAL_DIR`, and `ENV_LOG_MODE=silent` sets `silent`. It validates `secretName`,
  `region` and `strategy`, and makes `baseDir` absolute.
- `publishToEnv(secrets, { override, env })` puts each string value in `process.env`, and the whole
  secret, as JSON, in `AWS_SECRETS_JSON`. Child processes inherit both. A variable that still holds
  the value published last, by this process or by a parent process, is refreshed. Any other variable
  that exists stays as it is, unless `override` is true. It returns the names of the keys it skipped.
- `readSecrets()` returns the secret of this process, or parses the `AWS_SECRETS_JSON` that a parent
  process left. `hasSecrets()` says whether either exists.
- `createLogger`, `checkOnMandatoryKeys`, `isPlainObject`, `STRATEGIES`, `CONFIG_FILES` and
  `ENV_OPTIONS` are the building blocks that the wrappers share.

The types are in [`index.d.ts`](https://github.com/alecmestroni/cypress-aws-secrets-manager/blob/main/packages/core/index.d.ts).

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

Your copy holds only your settings. It runs the login script of the installed package, so
`npm update` brings the fixes. Node finds the package from the folder of your copy. With pnpm, it
also looks through the wrappers, so a wrapper alone is enough. Read the scripts before the first run,
because they run with your AWS credentials, and run them with `bash`, not `sh`.

The `credentials` method of `aws_assume_role.sh` rewrites `~/.aws/credentials` with the `[default]`
profile only. Back the file up, or use the `export` method.

## License

MIT
