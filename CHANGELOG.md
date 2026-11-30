# Changelog

Each package has its own version number. An entry names each package that it releases, with its
version.

## aws-secrets-manager-core 1.0.6, mocha-aws-secrets-manager 1.0.6, playwright-aws-secrets-manager 1.0.6

A fix for a regression of 1.0.5 that a new review of the published 1.0.5 found. It was reproduced on
1.0.5 first, and its tests fail on 1.0.5. cypress-aws-secrets-manager 3.0.5 does not change.

### mocha-aws-secrets-manager 1.0.6 and playwright-aws-secrets-manager 1.0.6

- A reuse no longer undoes what the process changed after the load. With `override: true` or a list in
  `allowUnsafeKeys` in the configuration file, 1.0.5 placed every key of the secret again in each
  Playwright worker, and in each Mocha worker that requires the register. So a value that a global
  setup gave after the load, such as the URL of a server that it starts, came back as the value of the
  secret, and a key that it removed came back. Now a reuse tries again only the keys that the first
  load skipped, with the `override` and `allowUnsafeKeys` of its own call. A second call that asks for
  more still places them, in the same process and in a child process.
- Both depend on `aws-secrets-manager-core` ^1.0.6.

### aws-secrets-manager-core 1.0.6

- `publishToEnv()` writes `AWS_SECRETS_SKIPPED`: the names of the keys that it skipped for `'set'` or
  `'unsafe'`, never a value. A publish that skips no such key removes it. Child processes inherit it.
- `publishToEnv()` takes `onlySkipped: true`, for a reuse: it tries only the keys that
  `AWS_SECRETS_SKIPPED` names, and leaves every other key as the process has it.
- `AWS_SECRETS_SKIPPED`, in any case, is a reserved name: a secret key of that name stays out, as
  `AWS_SECRETS_JSON` and `AWS_SECRETS_SOURCE` do. The constant is `SKIPPED_VARIABLE`.

## aws-secrets-manager-core 1.0.5, mocha-aws-secrets-manager 1.0.5, playwright-aws-secrets-manager 1.0.5, cypress-aws-secrets-manager 3.0.5

Fixes for the bugs that four new reviews of the published 1.0.4 and 3.0.4 found, and for a lock race on
Windows that the CI found. Each bug was reproduced on the published version first, and each fix has a
test that fails on 1.0.4.

### aws-secrets-manager-core 1.0.5

- A secret named by a partial ARN, an ARN without the random suffix, is reused again in the child
  processes and the workers. 1.0.4 read it from AWS again in each one: a regression of 1.0.4.
  `AWS_SECRETS_SOURCE` also holds the ARN as written, when AWS gave another ARN.
- Two updates of one secret at the same time, one by its name and one by its partial ARN, lose no
  merge when the name ends in a hyphen and six letters or digits, such as `my-team/e2e-runner`. The
  text of such an ARN looks like a full ARN, so 1.0.4 took two different locks. An ARN now also takes
  the lock of the name as written in it.
- On Windows, the update lock tries again when Windows refuses the lock folder for a moment: `EPERM`,
  `EACCES`, `EBUSY` or `ENOTEMPTY`. 1.0.4 could stop with that error when two processes updated at the
  same time.
- The assume-role login script asks the AWS CLI for JSON. With `output = text` in the profile, 1.0.4
  wrote empty keys to `~/.aws/credentials`, or exported them, and said that the login worked. Now a
  missing value stops the script, and it writes and exports nothing. The next run replaces a
  credentials file with the empty keys of 1.0.4.
- `loadSync` also gives the resolved options with a reuse: `{ reused: true, options }`. A wrapper can
  then apply the `override` and `allowUnsafeKeys` of its own call.
- The types:
  - `updateSecret` and `publishToEnv` take an object that an interface types. 1.0.4 refused it with
    TS2345, because an interface has no index signature.
  - `allowUnsafeKeys` takes a readonly list, such as `['NODE_OPTIONS'] as const`. 1.0.4 refused it with
    TS4104.
  - With `exactOptionalPropertyTypes`, `resolveOptions`, `loadSync` and `hasSecretsFor` take a
    `secretName` and a `region` of type `string | undefined`, such as `process.env.SECRET_NAME`. 1.0.4
    refused them with TS2379. The new type `OptionalOptions<T>` gives this form.

### mocha-aws-secrets-manager 1.0.5 and playwright-aws-secrets-manager 1.0.5

- A second `loadSecretsSync()` that reuses the secret applies the `override` and `allowUnsafeKeys` of
  its own call, in the same process and in a child process. 1.0.4 ignored them with no warning. The
  reuse still makes no AWS call, and it prints no second warning.
- The types take an object that an interface types in `updateSecret`, and a readonly list in
  `allowUnsafeKeys`.
- Both depend on `aws-secrets-manager-core` ^1.0.5.

### cypress-aws-secrets-manager 3.0.5

- `AWS_SSO_STRATEGY: false` runs the default strategy, `multi`, as `false` counts as not set for the
  other settings. 3.0.4 stopped with `Invalid strategy "false"`. So `AWS_SSO_STRATEGY: isCI && 'unset'`
  works.
- Outside Cypress, a stdout that takes no colors, such as a file, gets the progress lines without color
  codes. 3.0.4 wrote the codes there when stderr was a terminal.
- The types take an object that an interface types in `updateSecret`, and `false` for
  `AWS_SSO_STRATEGY`.
- With the core fixes above. It depends on `aws-secrets-manager-core` ^1.0.5.

### Documentation

- TypeScript: the form for one key inside a stored object casts the stored object:
  `{ db: { ...(getSecrets().db as object), host: 'new-host' } }`.
- Playwright: UI mode, watch mode and the VS Code extension read the secret once, when the session
  starts. Restart the session to read a new version.
- Mocha: the Quick start covers `aws-secrets.config.js` in a package with `"type": "module"`: use
  `export default`, or name the file `aws-secrets.config.cjs`. Every README gives the same rule for a
  credentials file.

## aws-secrets-manager-core 1.0.4, mocha-aws-secrets-manager 1.0.4, playwright-aws-secrets-manager 1.0.4, cypress-aws-secrets-manager 3.0.4

Fixes for the bugs that four new reviews of the published 1.0.3 and 3.0.3 found. Each bug was
reproduced on the published version first, and each fix has a test that fails on 1.0.3.

**After the upgrade, delete the folder of the local copy once.** 1.0.3 and 3.0.3 wrote the copy of a
full ARN to the file of its name. So a secret of the same name in another AWS account or region could
put its values in the copy that a load by name reads.

### aws-secrets-manager-core 1.0.4

- The secrets of one name in two AWS accounts or two regions are two secrets again. With 1.0.3, the
  second load by full ARN returned the first secret from the local copy, and an update by the ARN of
  one account wrote its values into the copy of the other. `hasSecretsFor` also said `true` for the ARN
  of another account, so a child process reused the wrong secret.
  - The local copy of a full ARN is the file of the name in it, with the random suffix, as in 1.0.2:
    `my-team/e2e-AbCdEf.json`.
  - An update by full ARN still rewrites the copy of the name, but only when AWS gave that ARN for the
    name: at a load by name in the same process, or at the one read by name that the update makes when
    a copy or `process.env` holds the name. When AWS does not tell, that copy stays, and a warning
    names it.
  - `AWS_SECRETS_SOURCE` holds the full ARN that AWS gave, and `loadSync` gives the parent the ARN that
    AWS gave to the child. A name whose ARN is not known is never the secret of a full ARN.
- The record of the last update in the temp folder holds a hash of the ARN. The 1.0.3 record held the
  ARN, so the account ID and the secret name. A record of 1.0.3 is still read.
- A full ARN goes to the endpoint of its own region. 1.0.3 went to the endpoint of the `region` option.
- A `region` that is no AWS region name, such as `EU-WEST-2`, `eu_west_2` or `eu-west-2 ` with a space,
  stops before any AWS call: `"region" must be an AWS region name, such as eu-west-1, not "EU-WEST-2".`
  With `multi`, 1.0.3 said that no login worked.
- In `AWS_SECRETS_NAME`, `AWS_SECRETS_REGION`, `AWS_SECRETS_PROFILE` and `AWS_SECRETS_LOCAL_DIR`, the
  text `false` turns the option off, and the text `true` stops with an error. 1.0.3 took both as names:
  `AWS_SECRETS_LOCAL_DIR=false` wrote the secret in clear text to a folder named `false`. A relative
  `AWS_SECRETS_LOCAL_DIR` starts from the current folder. 1.0.3 started it from `baseDir`, so two
  `baseDir` values kept two copies.
- The JSON check of `updateSecret` finds more values that JSON changes: an object of a class with no own
  keys, such as `URLSearchParams`, `Headers`, an `ArrayBuffer`, a `WeakRef` or an `Intl.Collator`, a
  `toJSON()` that returns nothing, an invalid `Date`, and `NaN` or `Infinity` in a `Number` object. The
  error names the path of the value, such as `target[0]` or `list[0].deep`. 1.0.3 stored these values
  as `{}` or `null`, and named the last key only, such as `0`.
- When `updateSecret` cannot write a local copy, as when `localDir` is a file, it returns the response
  of AWS, with a warning. It deletes a copy that it cannot write, so the next run reads AWS. A copy that
  it can neither write nor delete stops with an error that names the copy and says that AWS has the
  update. 1.0.3 threw after the update in AWS, and the error did not say that AWS had it.
- A secret that is not a JSON object prints the error block before the error, as a wrong name does.
  1.0.3 printed the error only. An empty `SecretString` gives `it is empty`: 1.0.3 called it binary.
- A `strategy` that is a list or an object names its kind: `Invalid strategy: a list.` 1.0.3 printed
  `Invalid strategy "unset"` for `['unset']`.
- `publishToEnv` checks `onSkip` before the first variable changes:
  `onSkip must be a function, such as (key, reason) => {}.` 1.0.3 threw a TypeError when it met the
  first skipped key, with the environment half published. `onSkip: null` counts as not set.
- `readSecrets()` returns the same object while `AWS_SECRETS_JSON` holds the same text. 1.0.3 parsed
  the variable again at each call.
- The assume-role login script:
  - with AWS CLI 1, prints the version that it found and the install page only. 1.0.3 also printed
    "Unable to install prerequisites."
  - keeps a valid SSO session of a profile in another account than the role, and assumes the role. 1.0.3
    logged in at each run.
- The types accept `false` for `profile`, `pathToCredentials`, `kmsKeyId`, `localDir` and `baseDir`, a
  logger with `log` in place of `info`, and `onSkip: null`, as the run time does.
  `UpdateSecretCommandOutput` fits the AWS SDK type both ways, also with `exactOptionalPropertyTypes`.

### mocha-aws-secrets-manager 1.0.4 and playwright-aws-secrets-manager 1.0.4

- An update by the full ARN of a secret of the same name in another account leaves `process.env` and
  `getSecrets()` as they are. 1.0.3 put the values of the other secret in them.
- `override: null` and `allowUnsafeKeys: null`, in code or in the configuration file, count as not set.
  1.0.3 stopped, and the register stopped only after it read the secret.
- A skip reason that a newer core adds gets the general warning. 1.0.3 threw a TypeError.
- The types accept `false` for the paths and the names, and a logger with `log` in place of `info`.
- Playwright: `getSecrets()` returns the same object at each call in a worker too, as the README says.
- Both depend on `aws-secrets-manager-core` ^1.0.4.

### cypress-aws-secrets-manager 3.0.4

- The local copy of a full ARN is the file of the name in it, with the random suffix, as in 3.0.2. With
  the core fixes above.
- An `AWS_SECRETS_LOCAL_DIR` that is an object gets "not an object":
  `AWS_SECRETS_LOCAL_DIR must be a folder name, not an object.` 3.0.3 said "not a object".
- The types accept `false` for `AWS_SECRETS_LOCAL_DIR`, `profile`, `kmsKeyId` and `pathToCredentials`,
  as the run time does.
- It depends on `aws-secrets-manager-core` ^1.0.4.

### Documentation

- The READMEs describe the local copy files, which copies `updateSecret` rewrites, the texts `false`
  and `true` in the environment variables, the region format, the JSON check, `onSkip` and
  `hasSecretsFor`.
- The Mocha and Playwright READMEs show the message for a missing option as 1.0.3 prints it.
- The Cypress README and MIGRATION.md say that Cypress turns the values of a task into JSON in the
  browser: the `updateSecret` task stores `NaN` as `null`, and a `Map` or a `Set` as `{}`.
- The 1.0.3 entry quoted the wrong message for a `strategy` of `true` from the Mocha and Playwright
  wrappers. It is corrected below.

## aws-secrets-manager-core 1.0.3, mocha-aws-secrets-manager 1.0.3, playwright-aws-secrets-manager 1.0.3, cypress-aws-secrets-manager 3.0.3

Fixes for the bugs that four new reviews of the published 1.0.2 and 3.0.2 found. Each bug was
reproduced on the published version first, and each fix has a test that fails on 1.0.2.

### aws-secrets-manager-core 1.0.3

- `false` turns off a path, a name or `baseDir` again, as in 1.0.1: the option counts as not set.
  1.0.2 stopped with `"localDir" must be a text, not a boolean`, so `localDir: ci && '.secrets'` and the
  Cypress setting `--env AWS_SECRETS_LOCAL_DIR=false` broke. In `resolveOptions`, a `false` in code also
  turns off the value of the configuration file. `localDir: true` still stops.
- A `strategy` that is not a text, such as `true`, gets a message that names the value and the
  strategies. `loadSecrets`, `updateSecret` and the Cypress plugin say
  `Invalid strategy "true". Use one of: ...`, as in 1.0.1. `resolveOptions`, which the Mocha and
  Playwright wrappers call, says:
  `"strategy" must be one of profile, default, unset, credentials, multi, not "true". Set it in one of: ...`
  1.0.2 said `"strategy" must be a text, not a boolean`.
- The types need neither the Node types nor the AWS SDK types. 1.0.2 took `UpdateSecretCommandOutput`
  from the AWS SDK, whose types need `@types/node`: a project without them, the default of TypeScript 7,
  failed with TS2307 and TS2591 unless it set `skipLibCheck`. The package now declares the type, and it
  fits the AWS SDK type of the same name.
- `updateSecret` knows the secret of its last write by the ARN. With 1.0.2, an update of a secret of the
  same name and region in another AWS account, on the same machine and within a minute, waited 10
  seconds and failed: `that is older than the update made on this machine`.
- The name and the full ARN of a secret are one secret also for the local copy and for `hasSecretsFor`.
  The local copy of a full ARN is the file of its name, without the random suffix: `my-team/e2e.json`,
  not `my-team/e2e-AbCdEf.json`. So an update by ARN rewrites the copy that a load by name reads. After
  the upgrade, the first load by ARN reads AWS once and writes the new file: delete the old one.
- With `multi`, a login that works on a region where Secrets Manager cannot be reached, such as a region
  with a typo, gives an error that says so, with the network error, such as `ENOTFOUND`. 1.0.2 said
  "All login attempts have been exhausted".
- With `multi`, a login that worked wins over an AWS SSO session of another attempt that has ended.
  1.0.2 said that the session of `default` had ended, and hid the AWS error of the login that worked.
  The error now also gives the login command of the ended session.
- `updateSecret` stops before any AWS call on a `Map`, a `Set`, a `WeakMap`, a `WeakSet`, a `RegExp`, an
  `Error` or a `Promise` in a value: JSON writes them as `{}`. 1.0.2 stored `{}` without a word.
- A custom logger gets the progress lines on `info`, and the status line on `log`. 1.0.2 sent every line
  to `log` when the logger had one: winston, whose `log` takes the level first, threw at each load. When
  `log` throws, the status line now goes to `info`.
- A `logger` without `info` (or `log`), `warn` and `error` functions stops before any AWS call:
  `"logger" must be an object with info (or log), warn and error functions, such as console.` 1.0.2
  threw a TypeError later.
- The message for a missing option names the folders that the search read, and "the options passed in
  code". 1.0.2 named "a parent folder" that the search did not read, and `loadSecrets()`, which the
  wrappers call for you.
- `publishToEnv` takes `onSkip(key, reason)`. It tells why each key stays out: `'invalid'`, `'unsafe'`
  or `'set'`.
- The types: `loadSync()` returns its options as `ResolvedOptions`, so `override` and
  `allowUnsafeKeys` have their types. The comment of `logger` names stderr, the real default.
- The SSO login script stops when the profile reaches another account than `ACCOUNT_ID_<ENV>`, before
  or after the login, and names both accounts. 1.0.2 read a wrong account as an ended session, logged
  in at each run, and ran the command with the wrong account. An answer of the AWS CLI that is not a
  12-digit account ID still counts as an ended session: the script logs in, as before.
- The assume-role login script:
  - gives the command of the `credentials` method the `[default]` profile that it wrote. 1.0.2 left the
    static AWS keys of the shell set, and the AWS SDK reads those first.
  - says that the `export` method gives the keys to the command of that run only. 1.0.2 said "for the
    current terminal session".
  - prints no grep error and no red cross on the first run of the `credentials` method.
  - stops with the version that it found and the install page when the AWS CLI is version 1. 1.0.2
    said "Unable to install prerequisites."
- Both login scripts keep their restart variable `AWS_AUTHENTICATE_BASH` out of your command, so a
  nested copy that dash starts restarts with bash again.

### mocha-aws-secrets-manager 1.0.3 and playwright-aws-secrets-manager 1.0.3

- An update by the full ARN of the loaded secret refreshes `process.env` and `getSecrets()`. 1.0.2
  refreshed them only after an update by the same name.
- The skip warnings come one for each reason. Only the warning for a variable that holds another value
  says to use `override: true`. 1.0.2 gave that advice also for names that `override` cannot place,
  such as `AWS_SECRETS_JSON`, and also when `override` was already true.
- Both depend on `aws-secrets-manager-core` ^1.0.3.

### cypress-aws-secrets-manager 3.0.3

- `--env AWS_SECRETS_LOCAL_DIR=false`, and `false` in `kmsKeyId`, `pathToCredentials` or `profile`,
  count as not set again, as in 3.0.1, and as `AWS_SECRETS_LOCAL_DIR=false` did in 2.3.4. 3.0.2 stopped
  the run with `"localDir" must be a text, not a boolean`.
- `--env AWS_SECRETS_LOCAL_DIR=true` fails with `AWS_SECRETS_LOCAL_DIR must be a folder name, not true.`
  The message names the setting, not the option of the core.
- `--env AWS_SSO_STRATEGY=true` gets the documented `Invalid strategy "true". Use one of: ...` again.
- The types need no `@types/node`.
- The README says which `--env` values Cypress turns into another type, and how to import the tasks in
  an ES module config.
- It depends on `aws-secrets-manager-core` ^1.0.3, which brings the core fixes above.

### Documentation

- The READMEs show the `CredentialsProviderError:` prefix of the `multi` reasons, and the quoted key
  names of the skip warnings.
- The core README says that the merge of `updateSecret` replaces each top-level key as a whole, that
  Node 20 writes unchanged numbers again, and which names share one local copy file.
- MIGRATION.md says that the new config name wins when both are set: 2.3.4 did the other way.
- Each README links this changelog.

Known, and not changed in this release: on Node 20, which the packages do not support, `updateSecret`
writes unchanged numbers again; the Playwright register prints a load error twice; the Cypress package
has no `exports` map, so an ES module imports `cypress-aws-secrets-manager/tasks.js`.

## aws-secrets-manager-core 1.0.2, mocha-aws-secrets-manager 1.0.2, playwright-aws-secrets-manager 1.0.2, cypress-aws-secrets-manager 3.0.2

Fixes for the bugs that four new reviews of the published 1.0.1 and 3.0.1 found. Each bug was
reproduced on the published version first, and each fix has a test that fails on 1.0.1.

### aws-secrets-manager-core 1.0.2

- `updateSecret` no longer loses a merge when Secrets Manager answers a read with the version before
  the last write, as it can for some seconds after the write. The reviews measured it on AWS: up to 7
  of 20 reads right after an update. An update now waits until a read returns the version that it
  wrote. For the next minute, an update on the same machine reads again while it gets an older version,
  and stops before it writes if it still gets one after 10 seconds. It tells the version that the last
  update replaced by its id, also when two versions have the same date.
- A stale lock goes to one process only. With 1.0.1, the processes that found the lock of a killed
  update at the same moment could all take it, and their merges overlapped.
- The name and the full ARN of a secret share one update lock. With 1.0.1, an update by name and one by
  ARN ran at the same time.
- With `multi`, a login that works on a missing secret, or on a secret that the role cannot read, gives
  an error that says so. It names the strategy, the secret, the region and the AWS error, such as
  `ResourceNotFoundException`. 1.0.1 said "Unable to log in".
- A `.js`, `.cjs` or `.mjs` credentials file that does not run gives the kind of the error and its line,
  never the text of the error. 1.0.1 printed the text, and a syntax or reference error quotes the file,
  so part of a key.
- `updateSecret` stops before any AWS call on a value that JSON cannot hold: a function, a Symbol, a
  BigInt, `NaN` or `Infinity`. 1.0.1 removed the stored key, or wrote `null`, without a word.
- An option of the wrong type gives an error that names the option and the type, before any AWS call,
  such as `"silent" must be true or false, not a string`. 1.0.1 read the text `'false'` as true. It
  sent a number as `secretName` to AWS from `loadSecrets`, and called it `"secretName" is missing` in
  `resolveOptions`. A number as `baseDir` stopped `resolveOptions` with an error of Node.
  `resolveOptions` also checks `override` and `allowUnsafeKeys`, so a wrong value in the configuration
  file stops the wrappers before the secret loads.
- `isPlainObject` is false for a `Map` or a `Date`. So `updateSecret` refuses a `Map`, whose entries
  1.0.1 dropped.
- A secret that holds valid JSON but no object, such as a list, says what it holds. 1.0.1 called it
  plaintext.
- With `multi`, a credentials file that lacks a key prints one error block. 1.0.1 printed two.
- The log says `profile: none set` when no profile is set. 1.0.1 printed `profile: undefined`.
- The assume-role login script:
  - runs your command with the role. With 1.0.1, an `AWS_PROFILE` that the shell exports stayed set,
    and the AWS SDK used the profile, not the role keys.
  - stops when the SSO login fails. 1.0.1 went on, and asked for a role without a login.
  - reuses the valid credentials of the environment in export mode. 1.0.1 never saw them.
  - prints the minutes that the credentials have left. 1.0.1 printed them modulo one hour.
- The types: `resolveOptions` takes and returns `override` and `allowUnsafeKeys`, as the type
  `ResolvedOptions`.

### mocha-aws-secrets-manager 1.0.2 and playwright-aws-secrets-manager 1.0.2

- After `updateSecret`, `process.env`, `getSecrets()` and `AWS_SECRETS_JSON` hold what AWS stores. A key
  with an `undefined` value stays as it is: 1.0.1 removed it from the process, while AWS kept it. A
  `Date` becomes its JSON text, and an `undefined` value inside an object goes, as in AWS.
- The warnings quote each key name, so an empty name shows.
- `updateSecret` returns `Promise<UpdateSecretCommandOutput>` in the types. 1.0.1 declared
  `Promise<object>`.
- Both depend on `aws-secrets-manager-core` ^1.0.2.

### cypress-aws-secrets-manager 3.0.2

- Depends on `aws-secrets-manager-core` ^1.0.2, so it gets every core fix above.

### Documentation

- The login scripts expand a `*` in the command to file names, so a `--spec` pattern runs fewer specs.
  Put such a command in an npm script.
- Core: in a package with `"type": "module"`, name the quick-start files `.cjs`. `checkOnMandatoryKeys`
  counts a falsy value as missing. Two secret names that normalize to the same path share one local
  copy.
- Mocha: in a package with `"type": "module"`, use `.mocharc.cjs`, or `--require`.
- Cypress: Cypress reads `--env AWS_SECRETS_LOCAL_DIR=1e3` as the number 1000. Under dash, an old SSO
  login copy runs the command without a login.
- MIGRATION.md: the assume-role script warns about an old Node.js, and goes on. `updateSecret` is a new
  export of the Cypress package. The new messages are listed.

## aws-secrets-manager-core 1.0.1, mocha-aws-secrets-manager 1.0.1, playwright-aws-secrets-manager 1.0.1, cypress-aws-secrets-manager 3.0.1

Fixes for the bugs that four reviews of the published packages found. Each bug was reproduced on the
published version first, and each fix has a test.

### aws-secrets-manager-core 1.0.1

- `updateSecret` no longer loses a merge when two updates of one secret overlap. The updates of one
  secret run one at a time: in one process, and across the processes of one machine, through a lock
  folder in the temp folder. A waiting update stops after 120 seconds, with an error that names the
  folder. Two machines can still overlap.
- `updateSecret` changes only the keys that it is asked to change. The other keys keep their stored
  text: 1.0.0 turned `1.0` into `1`, and dropped the last digits of a large integer. The local copy
  keeps the stored text too.
- `updateSecret` leaves a key whose value is `undefined` as it is. 1.0.0 deleted the key from AWS and
  from the local copy.
- The assume-role login script assumes the role with the profile of the environment, through
  `--profile`. With 1.0.0, static keys that the shell exports won over the profile, so another identity
  assumed the role, or AWS refused it.
- The local copy is written to a new file, then renamed. A process that reads it during a write gets
  the old file or the new one, never half a file. Windows refuses the rename while another process
  holds the file, so there the rename tries again for up to 2 seconds. A read that gets half a file,
  as from an older version that writes in place, tries again for up to half a second.
- `aws-secrets.config.json`, a JSON credentials file and a local copy can start with a UTF-8 byte order
  mark, as some Windows editors write.
- `publishToEnv`:
  - puts the keys named like members of `Object.prototype`, such as `toString`, in `process.env`. 1.0.0
    skipped them as existing variables.
  - removes a variable that still holds the value that it published last, when the secret now holds
    `null`.
  - skips a value with a NUL character, and reports it. 1.0.0 let the system cut the value at that
    character.
  - skips the keys `AWS_SECRETS_JSON` and `AWS_SECRETS_SOURCE`, and reports them. 1.0.0 lost their
    values without a word.
- `hasSecrets()` is false when `AWS_SECRETS_JSON` holds no JSON object, because `readSecrets()` then
  throws.
- An error prints once. An `updateSecret` of a missing secret, and a credentials file that misses a
  key, printed it twice.
- The error of `loadSync()` with a logger no longer names `loadSync()`, which the wrappers call for you.

### mocha-aws-secrets-manager 1.0.1 and playwright-aws-secrets-manager 1.0.1

- `updateSecret(values, options)` writes the secret that the options name. With 1.0.0,
  `AWS_SECRETS_NAME` and `AWS_SECRETS_REGION` won, so the update went to another secret.
- The options are checked before any AWS read: options that are not an object, an `override` that is
  not `true` or `false`, and an `allowUnsafeKeys` that is not a list of names. 1.0.0 took a wrong
  `override` without a word, and gave the other errors after the read.
- The warning about skipped keys gives the new reasons: a value with a NUL character, and the names
  that the core sets itself.
- Both depend on `aws-secrets-manager-core` ^1.0.1.

### mocha-aws-secrets-manager 1.0.1

- When the register cannot load the secret, it tries once and prints the error once. Mocha 11.8 and
  later load a `--require` file again with `import()` after `require()` fails, so 1.0.0 tried twice and
  printed the error twice.

### cypress-aws-secrets-manager 3.0.1

- The progress and status lines go to stdout again, as in 2.x. The warnings and errors stay on stderr.
  On stderr, Cypress 15.10 marks each line of a plugin, and Cypress 16 moves the block.
- A load error prints once. 3.0.0 printed it twice.
- A numeric `AWS_SECRETS_LOCAL_DIR`, such as `--env AWS_SECRETS_LOCAL_DIR=2024`, names a folder. 3.0.0
  stopped with a type error.
- `AWS_SECRET_MANAGER_CONFIG` wins over the old name `awsSecretsManagerConfig` when both are set.
- An `AWS_SECRET_MANAGER_CONFIG` given as text, such as `--env AWS_SECRET_MANAGER_CONFIG=my-team/e2e`,
  gets a clear error. 3.0.0 listed its characters as missing keys.
- The messages name `AWS_SECRET_MANAGER_CONFIG`, the documented name. `getSecretFromAWS` without an env
  object warns, and throws no type error.
- Depends on `aws-secrets-manager-core` ^1.0.1.

### Documentation

- `profile` and `default` read AWS SSO profiles only, as in 2.x. For another profile type, use `unset`
  with `AWS_PROFILE`. With `unset`, `AWS_PROFILE` wins over the key variables.
- `multi` moves on after any error, a missing secret too.
- The login scripts split the command on spaces: put a complex command in an npm script.
- A number reaches `process.env` through JavaScript, so `1.0` gives `1`. Store such a value as text.
- One run loads one secret. AWS limits a secret to 64 KB, which fits in one variable.
- With pnpm, add the core as a direct dependency before you copy a login script.
- Playwright: a configuration file in a `"type": "module"` package uses `export default`, or the
  `.cjs` extension. `updateSecret` from a subfolder layout takes `{ baseDir }`.
- Mocha: the register does not see `AWS_SECRETS_*` in a `.env` file. The "What you see" section shows
  the real output of a failed load.
- Cypress: the update example passes `{ log: false }`. On Cypress 15.x, only `allowCypressEnv: false`
  keeps the values out of the browser. `updateSecret` became an export in 3.0.0.
- A TypeScript project needs `@types/node`.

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
