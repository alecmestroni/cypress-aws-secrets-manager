const { SecretsManagerClient, GetSecretValueCommand, UpdateSecretCommand } = require('@aws-sdk/client-secrets-manager')
const { fromSSO } = require('@aws-sdk/credential-providers')
const converter = require('number-to-words')
const chalk = require('chalk')
const path = require('path')
const fs = require('fs')
const { createLogger, separator } = require('./logger')
const { createFilePath, getLocalSecrets, writeSecretsToFile } = require('./local-copy')
const { checkOnMandatoryKeys, isPlainObject, throwException, validateOptions } = require('./validate')

// The order 'multi' tries; 'multi' itself is not a client strategy.
const MULTI_STRATEGIES = ['profile', 'default', 'unset', 'credentials']
// A long-term IAM user key has no session token.
const MANDATORY_CREDENTIALS = ['accessKeyId', 'secretAccessKey']

const mask = (object) => Object.fromEntries(Object.keys(object).map((key) => [key, '*'.repeat(5)]))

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

  const { secrets } = await resolveSecret(options, log)
  logSecrets(log, secrets, secretName)

  if (localDir) {
    const jsonFilePath = resolveFrom(options, createFilePath(localDir, secretName))
    writeSecretsToFile(jsonFilePath, secrets)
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
    const { client, secrets: existingSecrets } = await resolveSecret(options, log)
    const updatedSecrets = { ...existingSecrets, ...values }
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
  } catch (err) {
    log.error('⚠️  Error updating secret: ' + err.message)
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
  for (const [index, strategy] of MULTI_STRATEGIES.entries()) {
    const attempt = index + 1
    let client
    let response
    try {
      client = createClient(options, strategy, attempt, log)
      response = await fetchSecret(client, options.secretName, log)
    } catch (err) {
      log.info(chalk.red(converter.toOrdinal(attempt) + ' attempt FAILED with ERROR: ') + chalk.white(err.message))
      failures.push(`${strategy}: ${err.message}`)
      continue
    }
    // Outside the try: a secret that does not parse is not a login failure to retry.
    return { client, secrets: parseSecret(response, options.secretName) }
  }
  throwException(log, 'All login attempts have been exhausted. Unable to log in using any supported credential strategy.\n' + failures.join('\n'))
}

async function getSecretsFromAws(options, strategy, log) {
  let client
  let response
  try {
    client = createClient(options, strategy, 1, log)
    response = await fetchSecret(client, options.secretName, log)
  } catch (err) {
    throwException(log, err)
  }
  return { client, secrets: parseSecret(response, options.secretName) }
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

function setClientWithCredentials(options, counter, log) {
  log.info('\n' + converter.toOrdinal(counter) + ' attempt: Trying to retrieve secrets using AWS credentials passed by user')
  if (!options.pathToCredentials) {
    throw new Error("The 'credentials' strategy needs the 'pathToCredentials' option")
  }
  // resolve(), not join(): an absolute path keeps the credentials outside the project.
  const credentials = readCredentialsFile(resolveFrom(options, options.pathToCredentials))
  checkOnMandatoryKeys(credentials, MANDATORY_CREDENTIALS, log)
  log.info('\n' + chalk.cyan('\nCredentials imported correctly: ') + chalk.white(JSON.stringify(mask(credentials), null, 1)))
  const { accessKeyId, secretAccessKey, sessionToken } = credentials
  return new SecretsManagerClient({
    region: options.region,
    credentials: { accessKeyId, secretAccessKey, ...(sessionToken && { sessionToken }) }
  })
}

// A JSON file is parsed, not required: require() caches it, so refreshed credentials went unseen.
// A .js file is still required; a path without extension still finds the .json file.
function readCredentialsFile(filePath) {
  const candidates = path.extname(filePath) ? [filePath] : [filePath, filePath + '.json']
  const found = candidates.find((candidate) => fs.existsSync(candidate))
  if (!found) {
    throw new Error(`Cannot find the credentials file "${filePath}"`)
  }
  if (['.js', '.cjs'].includes(path.extname(found))) {
    delete require.cache[found]
    return require(found)
  }
  let credentials
  try {
    credentials = JSON.parse(fs.readFileSync(found, 'utf8'))
  } catch {
    throw new Error(`The credentials file "${found}" is not valid JSON`)
  }
  if (!isPlainObject(credentials)) {
    throw new Error(`The credentials file "${found}" must hold a JSON object`)
  }
  return credentials
}

module.exports = { loadSecrets, updateSecret }
