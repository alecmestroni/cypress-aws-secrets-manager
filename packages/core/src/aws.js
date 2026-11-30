const { SecretsManagerClient, GetSecretValueCommand, UpdateSecretCommand } = require('@aws-sdk/client-secrets-manager')
const { fromSSO } = require('@aws-sdk/credential-providers')
const converter = require('number-to-words')
// The colors follow stderr, where the core logger writes.
const chalk = require('chalk').stderr
const path = require('path')
const fs = require('fs')
const { createLogger, separator } = require('./logger')
const { createFilePath, getLocalSecrets, writeSecretsToFile } = require('./local-copy')
const { REPORTED, checkOnMandatoryKeys, isPlainObject, throwException, validateOptions, reasonOf, stripBom } = require('./validate')
const { loadModule } = require('./load-module')
const { withSecretLock } = require('./lock')

// The order 'multi' tries; 'multi' itself is not a client strategy.
const MULTI_STRATEGIES = ['profile', 'default', 'unset', 'credentials']
// A long-term IAM user key has no session token.
const MANDATORY_CREDENTIALS = ['accessKeyId', 'secretAccessKey']

const mask = (object) => Object.fromEntries(Object.keys(object).map((key) => [key, '*'.repeat(5)]))

// Keeps the stored text of each number for the text written back: a JavaScript number turns 1.0 into 1
// and drops the last digits of a large integer, so a key that nobody changed would change.
const parseExact = (text) =>
  typeof JSON.rawJSON === 'function'
    ? JSON.parse(text, (key, value, context) => (typeof value === 'number' && context?.source !== undefined ? JSON.rawJSON(context.source) : value))
    : JSON.parse(text)

// An undefined value changes nothing: JSON.stringify would drop the key, and delete it from the secret.
const definedValues = (values) => Object.fromEntries(Object.entries(values).filter(([, value]) => value !== undefined))

// The AWS SDK ends each error that needs a new SSO login with this advice.
const SSO_LOGIN_ADVICE = 'aws sso login'
const ssoSessionEnded = (err) => typeof err?.message === 'string' && err.message.includes(SSO_LOGIN_ADVICE)

// The profile that an attempt logs in with. 'unset' uses the SDK chain, which reads AWS_PROFILE.
const profileOf = (options, strategy) => ({ profile: options.profile, default: 'default', unset: process.env.AWS_PROFILE })[strategy]

// A session that ended is no configuration error. The first line says so, and gives the command to copy.
function throwSessionEnded(log, profile, details) {
  const name = profile && (/^[\w.@+-]+$/.test(profile) ? profile : JSON.stringify(profile))
  const subject = profile ? `The AWS SSO session of profile "${profile}"` : 'The AWS SSO session'
  const command = name ? `${SSO_LOGIN_ADVICE} --profile ${name}` : SSO_LOGIN_ADVICE
  throwException(log, `${subject} has ended. Log in again with this command, then start the run again:\n  ${command}\n\n${details}`, 'The AWS SSO session has ended')
}

// Relative paths resolve from baseDir, the folder of the runner configuration.
const resolveFrom = (options, target) => path.resolve(options.baseDir ?? process.cwd(), target)

async function loadSecrets(options) {
  validateOptions(options)
  const log = createLogger(options)
  const { secretName, localDir } = options

  if (localDir) {
    const relativePath = createFilePath(localDir, secretName)
    const jsonFilePath = resolveFrom(options, relativePath)
    log.info(`Extracting local configurations from: "${jsonFilePath}"\n`)
    if (fs.existsSync(jsonFilePath)) {
      const secrets = getLocalSecrets(jsonFilePath)
      logSecrets(log, secrets, relativePath)
      return secrets
    }
    log.info('Local copy not found: fetching the secret from AWS Secrets Manager.')
    log.info(separator)
  }

  const { secrets, secretString } = await resolveSecret(options, log)
  logSecrets(log, secrets, secretName)

  if (localDir) {
    const jsonFilePath = resolveFrom(options, createFilePath(localDir, secretName))
    writeSecretsToFile(jsonFilePath, parseExact(secretString))
    log.info(`\n√ Secrets saved locally in: "${jsonFilePath}"`)
  }
  return secrets
}

async function updateSecret(options, values) {
  validateOptions(options)
  if (!isPlainObject(values)) {
    throw new Error('The values to merge must be an object of key/value pairs')
  }
  const log = createLogger(options)
  const { secretName, kmsKeyId, localDir } = options
  log.info('Updating secret value for secretName: ' + chalk.cyan(secretName) + (kmsKeyId ? ' with kmsKeyId: ' + chalk.cyan(kmsKeyId) : ''))

  try {
    return await withSecretLock(options, async () => {
      const { client, secretString } = await resolveSecret(options, log)
      const updatedSecrets = { ...parseExact(secretString), ...definedValues(values) }
      const response = await client.send(
        new UpdateSecretCommand({
          SecretId: secretName,
          SecretString: JSON.stringify(updatedSecrets),
          ...(kmsKeyId && { KmsKeyId: kmsKeyId })
        })
      )
      // The local copy wins over AWS on the next run, so a stale one would undo the update.
      if (localDir) {
        const jsonFilePath = resolveFrom(options, createFilePath(localDir, secretName))
        writeSecretsToFile(jsonFilePath, updatedSecrets)
        log.info(`√ Local copy updated in: "${jsonFilePath}"`)
      }
      log.log(chalk.green('\n√ ') + 'Secret updated successfully: ' + chalk.cyan(secretName))
      return response
    })
  } catch (err) {
    // A load error printed its block already.
    if (!err?.[REPORTED]) log.error('⚠️  Error updating secret: ' + err.message)
    throw err
  }
}

function logSecrets(log, secrets, source) {
  log.info(chalk.yellow('secrets: ') + JSON.stringify(mask(secrets), null, 1) + '\n')
  log.log(chalk.green('√ ') + chalk.white('Secret loaded correctly from: ') + chalk.cyan(`< ${source} >`))
}

// Returns the client that read the secret, so an update reuses the same credentials.
async function resolveSecret(options, log) {
  const strategy = options.strategy ?? 'multi'
  log.info('AWS SSO strategy: ' + JSON.stringify(strategy))
  return strategy === 'multi' ? tryMultiStrategy(options, log) : getSecretsFromAws(options, strategy, log)
}

async function tryMultiStrategy(options, log) {
  const failures = []
  // The first attempt whose SSO session ended. Another strategy can still succeed.
  let ended
  for (const [index, strategy] of MULTI_STRATEGIES.entries()) {
    const attempt = index + 1
    let client
    let response
    try {
      client = await createClient(options, strategy, attempt, log)
      response = await fetchSecret(client, options.secretName, log)
    } catch (err) {
      log.info(chalk.red(converter.toOrdinal(attempt) + ' attempt FAILED with ERROR: ') + chalk.white(err.message))
      failures.push(`${strategy}: ${err.message}`)
      if (!ended && ssoSessionEnded(err)) ended = { profile: profileOf(options, strategy) }
      continue
    }
    // Outside the try: a secret that does not parse is not a login failure to retry.
    return { client, secrets: parseSecret(response, options.secretName), secretString: response.SecretString }
  }
  const reasons = 'All login attempts have been exhausted. Unable to log in using any supported credential strategy.\n' + failures.join('\n')
  if (ended) throwSessionEnded(log, ended.profile, reasons)
  throwException(log, reasons)
}

async function getSecretsFromAws(options, strategy, log) {
  let client
  let response
  try {
    client = await createClient(options, strategy, 1, log)
    response = await fetchSecret(client, options.secretName, log)
  } catch (err) {
    if (ssoSessionEnded(err)) throwSessionEnded(log, profileOf(options, strategy), reasonOf(err))
    throwException(log, err)
  }
  return { client, secrets: parseSecret(response, options.secretName), secretString: response.SecretString }
}

async function fetchSecret(client, secretName, log) {
  const response = await client.send(
    new GetSecretValueCommand({
      SecretId: secretName,
      VersionStage: 'AWSCURRENT'
    })
  )
  log.info(chalk.green('\n√ ') + 'AWS SDK credentials are set up correctly!\n')
  log.info('Extracting secret from: ' + chalk.cyan('"AWS Secrets Manager"\n'))
  return response
}

// The messages never quote SecretString: a plaintext secret is the secret itself.
function parseSecret(response, secretName) {
  if (!response?.SecretString) {
    throw new Error(`Secret "${secretName}" has no SecretString: binary secrets are not supported`)
  }
  let secrets
  try {
    secrets = JSON.parse(response.SecretString)
  } catch {
    secrets = undefined
  }
  if (!isPlainObject(secrets)) {
    throw new Error(`Secret "${secretName}" is not a JSON object of key/value pairs: plaintext secrets are not supported`)
  }
  return secrets
}

function createClient(options, strategy, counter, log) {
  switch (strategy) {
    case 'profile':
      return setClientWithSSO(options, counter, log)
    case 'default':
      // A copy: the caller's options keep their own profile for the next calls.
      return setClientWithSSO({ ...options, profile: 'default' }, counter, log)
    case 'unset':
      return setClientWithoutCredentials(options, counter, log)
    case 'credentials':
      return setClientWithCredentials(options, counter, log)
    default:
      throw new Error('Strategy type: ' + chalk.cyan(strategy) + ' not supported')
  }
}

function setClientWithSSO(options, counter, log) {
  log.info('\n' + converter.toOrdinal(counter) + ' attempt: Trying to retrieve secrets using profile: ' + chalk.cyan(JSON.stringify(options.profile)))
  if (!options.profile) {
    throw new Error("The 'profile' strategy needs the 'profile' option")
  }
  return new SecretsManagerClient({
    region: options.region,
    credentials: fromSSO({ profile: options.profile })
  })
}

function setClientWithoutCredentials(options, counter, log) {
  log.info('\n' + converter.toOrdinal(counter) + ' attempt: Trying to retrieve secrets using AWS credentials from environment variables')
  return new SecretsManagerClient({ region: options.region })
}

async function setClientWithCredentials(options, counter, log) {
  log.info('\n' + converter.toOrdinal(counter) + ' attempt: Trying to retrieve secrets using AWS credentials passed by user')
  if (!options.pathToCredentials) {
    throw new Error("The 'credentials' strategy needs the 'pathToCredentials' option")
  }
  // resolve(), not join(): an absolute path keeps the credentials outside the project.
  const credentials = await readCredentialsFile(resolveFrom(options, options.pathToCredentials))
  checkOnMandatoryKeys(credentials, MANDATORY_CREDENTIALS, log)
  log.info('\n' + chalk.cyan('\nCredentials imported correctly: ') + chalk.white(JSON.stringify(mask(credentials), null, 1)))
  const { accessKeyId, secretAccessKey, sessionToken } = credentials
  return new SecretsManagerClient({
    region: options.region,
    credentials: { accessKeyId, secretAccessKey, ...(sessionToken && { sessionToken }) }
  })
}

const isFile = (candidate) => fs.statSync(candidate, { throwIfNoEntry: false })?.isFile() === true

// An existing file wins, so a file without extension that holds JSON is parsed. Else a path without
// extension finds what require() finds, as in 2.x: a .js or .json file, or the index of a folder.
const findCredentialsFile = (filePath) => {
  if (isFile(filePath)) return filePath
  if (path.extname(filePath)) return undefined
  try {
    return require.resolve(filePath)
  } catch {
    return undefined
  }
}

// A JSON file is parsed, not required: require() caches it, so refreshed credentials went unseen.
async function readCredentialsFile(filePath) {
  const found = findCredentialsFile(filePath)
  if (!found) {
    throw new Error(`Cannot find the credentials file "${filePath}"`)
  }
  if (['.js', '.cjs', '.mjs'].includes(path.extname(found))) {
    // A fresh read, so changed credentials are seen. An ES module gives its default export.
    return loadModule(found, { fresh: true })
  }
  let credentials
  try {
    credentials = JSON.parse(stripBom(fs.readFileSync(found, 'utf8')))
  } catch {
    throw new Error(`The credentials file "${found}" is not valid JSON`)
  }
  if (!isPlainObject(credentials)) {
    throw new Error(`The credentials file "${found}" must hold a JSON object`)
  }
  return credentials
}

module.exports = { loadSecrets, updateSecret }
