// Live check against a real AWS account. It creates two throwaway secrets, runs every strategy
// against them, and deletes them at the end. Run it by hand, never in CI:
//   AWS_IT_PROFILE=<sso profile> [AWS_IT_REGION=eu-west-2] npm run test:aws
const crypto = require('crypto')
const fs = require('fs')
const os = require('os')
const path = require('path')

const root = path.join(__dirname, '..', '..')
const fromRoot = (id) => require(require.resolve(id, { paths: [root] }))
const { SecretsManagerClient, CreateSecretCommand, DeleteSecretCommand, GetSecretValueCommand } = fromRoot('@aws-sdk/client-secrets-manager')
const { fromSSO } = fromRoot('@aws-sdk/credential-providers')
const { getSecretFromAWS, updateSecret } = require(root)

const profile = process.env.AWS_IT_PROFILE
const region = process.env.AWS_IT_REGION ?? 'eu-west-2'
if (!profile) {
  console.error('Set AWS_IT_PROFILE to an AWS SSO profile you are logged in with (aws sso login --profile <name>).')
  process.exit(2)
}

const run = crypto.randomBytes(4).toString('hex')
const name = `cypress-aws-secrets-manager-it/${run}`
const plaintextName = `${name}-plaintext`
const initial = { username: 'it-user', password: `it-password-${run}` }
const plaintextValue = `it-plaintext-${run}`
const rotated = `it-rotated-${run}`
const admin = new SecretsManagerClient({ region, credentials: fromSSO({ profile }) })
const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'casm-it-'))
const results = []
// Every value no check may find in the console. The credentials join it once they exist.
const neverPrinted = [initial.password, plaintextValue, rotated]

const assert = (condition, message) => {
  if (!condition) throw new Error(message)
}

// Secrets Manager is eventually consistent: a new secret or version can take a moment to show.
async function eventually(fn) {
  for (let attempt = 1; ; attempt++) {
    try {
      return await fn()
    } catch (err) {
      if (attempt === 5) throw err
      await new Promise((resolve) => setTimeout(resolve, 1000))
    }
  }
}

// Captures the console, and fails the check if any secret value reached it.
async function quietly(fn) {
  const lines = []
  const saved = { log: console.log, warn: console.warn, error: console.error }
  console.log = console.warn = console.error = (...args) => lines.push(args.join(' '))
  let value
  let failure
  try {
    value = await fn()
  } catch (err) {
    failure = err
  } finally {
    Object.assign(console, saved)
  }
  const printed = lines.join('\n')
  for (const secret of neverPrinted) {
    assert(!printed.includes(secret), 'a secret value or a credential was printed')
  }
  return { value, failure, printed }
}

async function check(title, fn) {
  try {
    await fn()
    results.push({ check: title, result: 'PASS' })
  } catch (err) {
    results.push({ check: title, result: 'FAIL', reason: err.message })
  }
}

async function withEnv(vars, fn) {
  const saved = Object.fromEntries(Object.keys(vars).map((key) => [key, process.env[key]]))
  for (const [key, value] of Object.entries(vars)) {
    if (value === undefined) delete process.env[key]
    else process.env[key] = value
  }
  try {
    return await fn()
  } finally {
    for (const [key, value] of Object.entries(saved)) {
      if (value === undefined) delete process.env[key]
      else process.env[key] = value
    }
  }
}

async function load(env, directory = tmp) {
  const { value, failure, printed } = await quietly(() => getSecretFromAWS(env, directory))
  if (failure) throw failure
  return { env: value, printed }
}

async function main() {
  const tags = [{ Key: 'purpose', Value: 'cypress-aws-secrets-manager-it' }]
  const created = await admin.send(new CreateSecretCommand({ Name: name, SecretString: JSON.stringify(initial), Tags: tags }))
  await admin.send(new CreateSecretCommand({ Name: plaintextName, SecretString: plaintextValue, Tags: tags }))
  for (const secretId of [name, plaintextName]) {
    await eventually(() => admin.send(new GetSecretValueCommand({ SecretId: secretId })))
  }
  const config = { secretName: name, region, profile }

  await check("strategy 'profile' reads the secret", async () => {
    const { env } = await load({ AWS_SSO_STRATEGY: 'profile', awsSecretsManagerConfig: config })
    assert(env.password === initial.password, 'wrong password')
  })

  await check("strategy 'multi' (the default) reads the secret on its first attempt", async () => {
    const { env } = await load({ awsSecretsManagerConfig: config })
    assert(env.username === initial.username, 'wrong username')
  })

  const credentials = await fromSSO({ profile })()
  neverPrinted.push(...[credentials.secretAccessKey, credentials.sessionToken].filter(Boolean))
  await check("strategy 'unset' reads the secret with credentials in environment variables", async () => {
    const vars = {
      AWS_PROFILE: undefined,
      AWS_ACCESS_KEY_ID: credentials.accessKeyId,
      AWS_SECRET_ACCESS_KEY: credentials.secretAccessKey,
      AWS_SESSION_TOKEN: credentials.sessionToken
    }
    const { env } = await withEnv(vars, () => load({ AWS_SSO_STRATEGY: 'unset', awsSecretsManagerConfig: config }))
    assert(env.password === initial.password, 'wrong password')
  })

  await check("strategy 'multi' moves past a broken profile to the next strategy", async () => {
    const env = { awsSecretsManagerConfig: { ...config, profile: `it-missing-profile-${run}` } }
    // Static keys in the environment come first in the default chain, so they would pick the account.
    const vars = { AWS_PROFILE: profile, AWS_ACCESS_KEY_ID: undefined, AWS_SECRET_ACCESS_KEY: undefined, AWS_SESSION_TOKEN: undefined }
    const loaded = await withEnv(vars, () => load(env))
    assert(loaded.env.password === initial.password, 'wrong password')
    assert(/1st attempt FAILED/.test(loaded.printed), 'the first attempt did not fail as expected')
  })

  await check("strategy 'credentials' reads an absolute pathToCredentials", async () => {
    const file = path.join(tmp, 'outside', 'creds.json')
    fs.mkdirSync(path.dirname(file), { recursive: true })
    const { accessKeyId, secretAccessKey, sessionToken } = credentials
    fs.writeFileSync(file, JSON.stringify({ accessKeyId, secretAccessKey, sessionToken }), { mode: 0o600 })
    const env = { AWS_SSO_STRATEGY: 'credentials', awsSecretsManagerConfig: { ...config, pathToCredentials: file } }
    const loaded = await load(env, path.join(tmp, 'project'))
    assert(loaded.env.password === initial.password, 'wrong password')
  })

  const cache = path.join(tmp, 'cache')
  const cachedEnv = { AWS_SECRETS_LOCAL_DIR: cache, awsSecretsManagerConfig: config }
  const cacheFile = path.join(cache, `${name}.json`)
  await check('the local copy is written owner-only, then read instead of AWS', async () => {
    const first = await load(cachedEnv)
    assert(first.printed.includes('Local copy not found'), 'the first run found a local copy')
    assert((fs.statSync(cacheFile).mode & 0o777) === 0o600, 'the local copy is not 0600')
    assert((fs.statSync(path.dirname(cacheFile)).mode & 0o777) === 0o700, 'the local copy folder is not 0700')
    // A key that only the local copy holds proves the second run never asked AWS.
    const local = JSON.parse(fs.readFileSync(cacheFile, 'utf8'))
    fs.writeFileSync(cacheFile, JSON.stringify({ ...local, onlyInLocalCopy: 'yes' }))
    const second = await load(cachedEnv)
    assert(second.env.onlyInLocalCopy === 'yes', 'the second run did not read the local copy')
    assert(second.env.password === initial.password, 'wrong password from the local copy')
  })

  await check("updateSecret with strategy 'multi' merges the new key in AWS and in the local copy", async () => {
    const { failure } = await quietly(() => updateSecret(cachedEnv, { rotated }, tmp))
    if (failure) throw failure
    await eventually(async () => {
      const stored = JSON.parse((await admin.send(new GetSecretValueCommand({ SecretId: name }))).SecretString)
      assert(stored.rotated === rotated && stored.password === initial.password, 'AWS does not hold the merged secret')
    })
    const local = JSON.parse(fs.readFileSync(cacheFile, 'utf8'))
    assert(local.rotated === rotated && !('onlyInLocalCopy' in local), 'the local copy does not mirror the updated secret')
  })

  await check('a full ARN works, and its local file keeps the random suffix', async () => {
    const env = { AWS_SECRETS_LOCAL_DIR: path.join(tmp, 'arn-cache'), awsSecretsManagerConfig: { ...config, secretName: created.ARN } }
    await load(env)
    const suffixed = created.ARN.split(':secret:')[1]
    assert(fs.existsSync(path.join(tmp, 'arn-cache', `${suffixed}.json`)), 'no local file named after the ARN')
  })

  await check('a plaintext secret is refused and its value is never printed', async () => {
    const env = { awsSecretsManagerConfig: { ...config, secretName: plaintextName } }
    const { failure } = await quietly(() => getSecretFromAWS(env, tmp))
    assert(failure?.message.includes('plaintext secrets are not supported'), 'the plaintext secret was not refused')
    assert(!failure.message.includes(plaintextValue), 'the error quotes the value')
  })
}

main()
  .catch((err) => results.push({ check: 'setup', result: 'FAIL', reason: err.message }))
  .finally(async () => {
    for (const secretId of [name, plaintextName]) {
      await admin.send(new DeleteSecretCommand({ SecretId: secretId, ForceDeleteWithoutRecovery: true })).catch(() => {})
    }
    fs.rmSync(tmp, { recursive: true, force: true })
    console.table(results)
    process.exit(results.some(({ result }) => result === 'FAIL') ? 1 : 0)
  })
