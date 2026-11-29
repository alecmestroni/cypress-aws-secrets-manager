const { SecretsManagerClient, GetSecretValueCommand, UpdateSecretCommand } = require('@aws-sdk/client-secrets-manager')
const { fromSSO } = require('@aws-sdk/credential-providers')
const converter = require('number-to-words')
const chalk = require('chalk')
const path = require('path')
const fs = require('fs')
const { info, log, error } = require('./logger')

// The order 'multi' tries; 'multi' itself is not a client strategy.
const MULTI_STRATEGIES = ['profile', 'default', 'unset', 'credentials']
const MANDATORY_CONFIG_KEYS = ['secretName', 'region']
// A long-term IAM user key has no session token.
const MANDATORY_CREDENTIALS = ['accessKeyId', 'secretAccessKey']
const ARN_REGEX = /^arn:aws[\w-]*:secretsmanager:[^:]+:[^:]+:secret:(.+)$/

const separator = chalk.grey('\n====================================================================================================\n')

const isPlainObject = (value) => value !== null && typeof value === 'object' && !Array.isArray(value)

// A full ARN keeps its random suffix in the file name, so two secrets never share one file.
const createFilePath = (directory, secretName) => {
  const arn = secretName.match(ARN_REGEX)
  const filePath = path.join(directory, (arn ? arn[1] : secretName) + '.json')
  const relative = path.relative(directory, filePath)
  if (relative.startsWith('..' + path.sep) || path.isAbsolute(relative)) {
    throw new Error(`The secret name "${secretName}" resolves outside the local secrets directory`)
  }
  return filePath
}

// The local copy holds the secrets in clear text: only the owner may read it.
const writeSecretsToFile = (jsonFilePath, secrets) => {
  const directory = path.dirname(jsonFilePath)
  if (!fs.existsSync(directory)) {
    fs.mkdirSync(directory, { recursive: true, mode: 0o700 })
  }
  fs.writeFileSync(jsonFilePath, JSON.stringify(secrets, null, 1), { mode: 0o600 })
  fs.chmodSync(jsonFilePath, 0o600)
}

// A JSON.parse error quotes its input, so the messages never pass it on.
const getLocalSecrets = (jsonFilePath) => {
  let jsonData
  try {
    jsonData = fs.readFileSync(jsonFilePath, 'utf8')
  } catch (err) {
    throw new Error(`⚠️  \x1B[37mError reading JSON file: ${err}`)
  }
  let secrets
  try {
    secrets = JSON.parse(jsonData)
  } catch {
    throw new Error(`⚠️  \x1B[37mError reading JSON file: "${jsonFilePath}" is not valid JSON`)
  }
  if (!isPlainObject(secrets)) {
    throw new Error(`⚠️  \x1B[37mError reading JSON file: "${jsonFilePath}" must hold a JSON object of key/value pairs`)
  }
  return secrets
}

const mergeSecrets = (env, secrets) => {
  return {
    ...env,
    ...secrets
  }
}

function logSecrets(secrets, source) {
  const masked = Object.fromEntries(Object.keys(secrets).map((k) => [k, '*'.repeat(5)]))
  info(chalk.yellow('secrets: ') + JSON.stringify(masked, null, 1) + '\n')
  log(chalk.green('√ ') + chalk.white('Secret loaded correctly from: ') + chalk.cyan(`< ${source} >`))
}

const updateEnvWithSecrets = (env, secrets, source) => {
  env = mergeSecrets(env, secrets)
  return env
}

// Prints key names only: the object can hold credentials.
function checkOnMandatoryKeys(objectToControl, mandatoryKeys) {
  const missingProperties = mandatoryKeys.filter((property) => !objectToControl?.[property])

  if (missingProperties.length > 0) {
    log(chalk.red('ConfigurationError!\n') + chalk.yellow('The object MUST contain these mandatory properties: ') + chalk.white(mandatoryKeys))
    log(chalk.green('\nPassed keys: ') + JSON.stringify(Object.keys(objectToControl ?? {})))
    log(chalk.red('\nMissing: ') + JSON.stringify(missingProperties, null, 1))
    throwException('The object MUST contain these mandatory properties: ' + mandatoryKeys)
  }
}

async function getAwsSecrets(strategy, awsSecretsManagerConfig, directory) {
  info('AWS SSO strategy: ' + JSON.stringify(strategy))
  const { secrets } = await resolveSecret(strategy, awsSecretsManagerConfig, directory)
  return secrets
}

// Returns the client that read the secret, so an update reuses the same credentials.
async function resolveSecret(strategy, awsSecretsManagerConfig, directory) {
  if (strategy === 'multi') {
    return tryMultiStrategy(awsSecretsManagerConfig, directory)
  }
  return getSecretsFromAws(awsSecretsManagerConfig, strategy, directory)
}

async function tryMultiStrategy(awsSecretsManagerConfig, directory) {
  const failures = []
  for (const [index, strategy] of MULTI_STRATEGIES.entries()) {
    const attempt = index + 1
    let client
    let response
    try {
      client = createClient(awsSecretsManagerConfig, strategy, attempt, directory)
      response = await fetchSecret(client, awsSecretsManagerConfig.secretName)
    } catch (err) {
      info(chalk.red(converter.toOrdinal(attempt) + ' attempt FAILED with ERROR: ') + chalk.white(err.message))
      failures.push(`${strategy}: ${err.message}`)
      continue
    }
    // Outside the try: a secret that does not parse is not a login failure to retry.
    return { client, secrets: parseSecret(response, awsSecretsManagerConfig.secretName) }
  }
  throwException(
    'All login attempts have been exhausted. Unable to log in using any supported credential strategy.\n' + failures.join('\n')
  )
}

async function getSecretsFromAws(awsSecretsManagerConfig, strategy, directory) {
  let client
  let response
  try {
    client = createClient(awsSecretsManagerConfig, strategy, 1, directory)
    response = await fetchSecret(client, awsSecretsManagerConfig.secretName)
  } catch (err) {
    throwException(err)
  }
  return { client, secrets: parseSecret(response, awsSecretsManagerConfig.secretName) }
}

async function fetchSecret(client, secretName) {
  const response = await client.send(
    new GetSecretValueCommand({
      SecretId: secretName,
      VersionStage: 'AWSCURRENT'
    })
  )

  info(chalk.green('\n√ ') + 'AWS SDK credentials are set up correctly!\n')
  info('Extracting secret from: ' + chalk.cyan('"AWS Secrets Manager"\n'))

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

function createClient(awsSecretsManagerConfig, strategy, counter = 1, directory) {
  switch (strategy) {
    case 'profile':
      return setClientWithSSO(awsSecretsManagerConfig, counter)
    case 'default':
      // A copy: the caller's config keeps its own profile for the next calls.
      return setClientWithSSO({ ...awsSecretsManagerConfig, profile: 'default' }, counter)
    case 'unset':
      return setClientWithoutCredentials(awsSecretsManagerConfig, counter)
    case 'credentials':
      return setClientWithCredentials(awsSecretsManagerConfig, directory, counter)
    default:
      throw new Error('Strategy type: ' + chalk.cyan(strategy) + ' not supported')
  }
}

function setClientWithSSO(awsSecretsManagerConfig, counter = 1) {
  info(
    '\n' +
      converter.toOrdinal(counter) +
      ' attempt: Trying to retrieve secrets using profile: ' +
      chalk.cyan(JSON.stringify(awsSecretsManagerConfig.profile))
  )
  if (!awsSecretsManagerConfig.profile) {
    throw new Error("Missing 'profile' key in awsSecretsManagerConfig")
  }
  return new SecretsManagerClient({
    region: awsSecretsManagerConfig.region,
    credentials: fromSSO({ profile: awsSecretsManagerConfig.profile })
  })
}

function setClientWithoutCredentials(awsSecretsManagerConfig, counter = 1) {
  info('\n' + converter.toOrdinal(counter) + ' attempt: Trying to retrieve secrets using AWS credentials from environment variables')
  return new SecretsManagerClient({
    region: awsSecretsManagerConfig.region
  })
}

function setClientWithCredentials(awsSecretsManagerConfig, directory, counter = 1) {
  info('\n' + converter.toOrdinal(counter) + ' attempt: Trying to retrieve secrets using AWS credentials passed by user')
  if (!awsSecretsManagerConfig.pathToCredentials) {
    throw new Error("Missing 'pathToCredentials' key in awsSecretsManagerConfig")
  }
  // resolve(), not join(): an absolute path keeps the credentials outside the project.
  const credentials = readCredentialsFile(path.resolve(directory ?? process.cwd(), awsSecretsManagerConfig.pathToCredentials))
  checkOnMandatoryKeys(credentials, MANDATORY_CREDENTIALS)
  const hiddenCredentials = Object.fromEntries(Object.keys(credentials).map((key) => [key, '*'.repeat(5)]))
  info('\n' + chalk.cyan('\nCredentials imported correctly: ') + chalk.white(JSON.stringify(hiddenCredentials, null, 1)))
  const { accessKeyId, secretAccessKey, sessionToken } = credentials
  return new SecretsManagerClient({
    region: awsSecretsManagerConfig.region,
    credentials: { accessKeyId, secretAccessKey, ...(sessionToken && { sessionToken }) }
  })
}

// A JSON file is parsed, not required: require() caches it, so refreshed credentials went unseen.
// A .js file is still required, as before; a path without extension still finds the .json file.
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

const throwException = (errorMessage, logInTerminal = true, throwError = true) => {
  if (errorMessage == 'ExpiredTokenException: The security token included in the request is expired') {
    errorMessage += " or maybe the environment not configured correctly to use the 'unset' strategy"
  }
  if (logInTerminal) {
    error('\n⚠️  Incorrect plugin configuration!')
    error('ERROR: ' + errorMessage)
    log(separator)
  }
  if (throwError) throw Error(errorMessage)
}

async function updateSecret(env, secretValue, directory) {
  const awsSecretsManagerConfig = env?.awsSecretsManagerConfig ?? env?.AWS_SECRET_MANAGER_CONFIG
  if (!awsSecretsManagerConfig) {
    throw new Error('Missing awsSecretsManagerConfig in env variables: cannot update the secret')
  }
  checkOnMandatoryKeys(awsSecretsManagerConfig, MANDATORY_CONFIG_KEYS)
  if (!isPlainObject(secretValue)) {
    throw new Error('secretValue must be an object of key/value pairs')
  }
  const { secretName, kmsKeyId } = awsSecretsManagerConfig
  const strategy = env.AWS_SSO_STRATEGY ?? 'multi'
  info('Updating secret value for secretName: ' + chalk.cyan(secretName) + ' for kmsKeyId: ' + chalk.cyan(kmsKeyId))

  try {
    info('AWS SSO strategy: ' + JSON.stringify(strategy))
    const { client, secrets: existingSecrets } = await resolveSecret(strategy, awsSecretsManagerConfig, directory)
    const updatedSecrets = { ...existingSecrets, ...secretValue }
    const response = await client.send(
      new UpdateSecretCommand({
        SecretId: secretName,
        SecretString: JSON.stringify(updatedSecrets),
        ...(kmsKeyId && { KmsKeyId: kmsKeyId })
      })
    )
    // The local copy wins over AWS on the next run, so a stale one would undo the update.
    if (env.AWS_SECRETS_LOCAL_DIR) {
      const jsonFilePath = path.resolve(directory ?? process.cwd(), createFilePath(env.AWS_SECRETS_LOCAL_DIR, secretName))
      writeSecretsToFile(jsonFilePath, updatedSecrets)
      info(`√ Local copy updated in: "${jsonFilePath}"`)
    }
    log(chalk.green('\n√ ') + 'Secret updated successfully: ' + chalk.cyan(secretName))
    return response
  } catch (err) {
    error('⚠️  Error updating secret: ' + err.message)
    throw err
  }
}

module.exports = {
  createFilePath,
  getLocalSecrets,
  updateEnvWithSecrets,
  checkOnMandatoryKeys,
  getAwsSecrets,
  writeSecretsToFile,
  updateSecret,
  logSecrets
}
