// The colors follow stderr, where the core logger writes.
const chalk = require('chalk').stderr
const core = require('aws-secrets-manager-core')

const MANDATORY_KEYS = ['secretName', 'region']

const readConfig = (env) => env?.awsSecretsManagerConfig ?? env?.AWS_SECRET_MANAGER_CONFIG

// Cypress keeps the settings in config.env. The core takes one options object.
function toCoreOptions(env, config, directory) {
  const { secretName, region, profile, kmsKeyId, pathToCredentials } = config
  return {
    secretName,
    region,
    profile,
    kmsKeyId,
    pathToCredentials,
    strategy: env.AWS_SSO_STRATEGY ?? 'multi',
    localDir: env.AWS_SECRETS_LOCAL_DIR,
    baseDir: directory ?? process.cwd(),
    silent: env.ENV_LOG_MODE === 'silent'
  }
}

async function getSecretFromAWS(env, directory) {
  const log = core.createLogger({ silent: env.ENV_LOG_MODE === 'silent' })
  log.log(core.separator)
  log.log('Starting plugin: ' + chalk.green('cypress-aws-secrets-manager\n'))

  const config = readConfig(env)
  if (!config) {
    log.warn('⚠️  Missing awsSecretsManagerConfig in env variables. Continuing without secrets!')
    return env
  }
  // Checked here, so the log lists the keys of the Cypress config object.
  core.checkOnMandatoryKeys(config, MANDATORY_KEYS, log)

  try {
    const secrets = await core.loadSecrets(toCoreOptions(env, config, directory))
    return { ...env, ...secrets }
  } catch (err) {
    log.error(`⚠️  ${err.message}`)
    throw new Error(`Uncaught error loading secrets: ${err.message}`)
  }
}

async function updateSecret(env, secretValue, directory) {
  const config = readConfig(env)
  if (!config) {
    throw new Error('Missing awsSecretsManagerConfig in env variables: cannot update the secret')
  }
  core.checkOnMandatoryKeys(config, MANDATORY_KEYS, core.createLogger({ silent: env.ENV_LOG_MODE === 'silent' }))
  if (!core.isPlainObject(secretValue)) {
    throw new Error('secretValue must be an object of key/value pairs')
  }
  return core.updateSecret(toCoreOptions(env, config, directory), secretValue)
}

module.exports = { getSecretFromAWS, updateSecret }
