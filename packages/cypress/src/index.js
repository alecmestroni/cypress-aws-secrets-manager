// The colors follow stdout, where the progress lines go.
const chalk = require('chalk')
const core = require('aws-secrets-manager-core')

const MANDATORY_KEYS = ['secretName', 'region']
const CONFIG_KEY = 'AWS_SECRET_MANAGER_CONFIG'
// The core sets it on an error whose block it printed already.
const REPORTED = Symbol.for('aws-secrets-manager-core.reported')

// The core colors its lines for stderr. A stdout that takes no colors, such as a file, gets them without the codes.
const COLOR_CODES = /\u001b\[[0-9;]*m/g
const forStdout = (args) => (chalk.level > 0 ? args : args.map((arg) => (typeof arg === 'string' ? arg.replace(COLOR_CODES, '') : arg)))

// As in 2.x: the progress goes to stdout, the warnings and the errors to stderr. Cypress marks
// or reorders the lines of a plugin on stderr.
const toConsole = {
  log: (...args) => console.log(...forStdout(args)),
  warn: (...args) => console.warn(...args),
  error: (...args) => console.error(...args)
}
const createLogger = (env) => core.createLogger({ logger: toConsole, silent: env?.ENV_LOG_MODE === 'silent' })

// The documented name first, so a value on the command line wins over the old name in the config file.
const readConfig = (env) => env?.[CONFIG_KEY] ?? env?.awsSecretsManagerConfig

// A text, such as --env AWS_SECRET_MANAGER_CONFIG=my-team/e2e, holds no secretName and no region.
function checkConfig(config, log) {
  if (!core.isPlainObject(config)) {
    throw new Error(`${CONFIG_KEY} must be an object with secretName and region, such as {"secretName":"my-team/e2e","region":"eu-west-1"}`)
  }
  // Checked here, so the log lists the keys of the Cypress config object.
  core.checkOnMandatoryKeys(config, MANDATORY_KEYS, log)
}

// Cypress turns --env AWS_SECRETS_LOCAL_DIR=2024 into a number, and a folder name is text. It turns =false into
// false, which turns the local copy off, as in 2.x. The core names its own option, so the plugin names this one.
function localDirOf(value) {
  if (typeof value === 'number') return String(value)
  if (value == null || value === false || typeof value === 'string') return value
  const kind = Array.isArray(value) ? 'a list' : `${/^[aeiou]/.test(typeof value) ? 'an' : 'a'} ${typeof value}`
  throw new Error(`AWS_SECRETS_LOCAL_DIR must be a folder name, not ${value === true ? 'true' : kind}.`)
}

// Cypress keeps the settings in config.env. The core takes one options object.
function toCoreOptions(env, config, directory) {
  const { secretName, region, profile, kmsKeyId, pathToCredentials } = config
  return {
    secretName,
    region,
    profile,
    kmsKeyId,
    pathToCredentials,
    // false counts as not set, as for the other settings, so `isCI && 'unset'` works.
    strategy: env.AWS_SSO_STRATEGY === false ? 'multi' : (env.AWS_SSO_STRATEGY ?? 'multi'),
    localDir: localDirOf(env.AWS_SECRETS_LOCAL_DIR),
    baseDir: directory ?? process.cwd(),
    silent: env.ENV_LOG_MODE === 'silent',
    logger: toConsole
  }
}

async function getSecretFromAWS(env, directory) {
  const log = createLogger(env)
  log.log(core.separator)
  log.log('Starting plugin: ' + chalk.green('cypress-aws-secrets-manager\n'))

  const config = readConfig(env)
  if (!config) {
    log.warn(`⚠️  Missing ${CONFIG_KEY} in env variables. Continuing without secrets!`)
    return env ?? {}
  }
  checkConfig(config, log)

  try {
    const secrets = await core.loadSecrets(toCoreOptions(env, config, directory))
    return { ...env, ...secrets }
  } catch (err) {
    if (!err?.[REPORTED]) log.error(`⚠️  ${err.message}`)
    throw new Error(`Uncaught error loading secrets: ${err.message}`)
  }
}

async function updateSecret(env, secretValue, directory) {
  const config = readConfig(env)
  if (!config) {
    throw new Error(`Missing ${CONFIG_KEY} in env variables: cannot update the secret`)
  }
  checkConfig(config, createLogger(env))
  if (!core.isPlainObject(secretValue)) {
    throw new Error('secretValue must be an object of key/value pairs')
  }
  return core.updateSecret(toCoreOptions(env, config, directory), secretValue)
}

module.exports = { getSecretFromAWS, updateSecret }
