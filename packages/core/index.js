const { createLogger, separator } = require('./src/logger')
const { STRATEGIES, checkOnMandatoryKeys, isPlainObject } = require('./src/validate')
const { resolveOptions, CONFIG_FILES, ENV_OPTIONS } = require('./src/options')
const { publishToEnv, readSecrets, hasSecrets, resetEnvState, JSON_VARIABLE } = require('./src/env')

// The AWS SDK loads on the first call: a test worker that only reads the environment never loads it.
const aws = () => require('./src/aws')

async function loadSecrets(options) {
  return aws().loadSecrets(options)
}

async function updateSecret(options, values) {
  return aws().updateSecret(options, values)
}

module.exports = {
  loadSecrets,
  updateSecret,
  resolveOptions,
  publishToEnv,
  readSecrets,
  hasSecrets,
  resetEnvState,
  createLogger,
  checkOnMandatoryKeys,
  isPlainObject,
  separator,
  STRATEGIES,
  JSON_VARIABLE,
  CONFIG_FILES,
  ENV_OPTIONS
}
