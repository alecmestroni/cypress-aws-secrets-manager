const { createLogger, separator } = require('./src/logger')
const { STRATEGIES, checkOnMandatoryKeys, isPlainObject } = require('./src/validate')
const { resolveOptions, CONFIG_FILES, ENV_OPTIONS } = require('./src/options')
const { publishToEnv, readSecrets, hasSecrets, hasSecretsFor, resetEnvState, isUnsafeEnvName, JSON_VARIABLE, SOURCE_VARIABLE, SKIPPED_VARIABLE } = require('./src/env')
const { loadSync } = require('./src/sync')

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
  loadSync,
  resolveOptions,
  publishToEnv,
  readSecrets,
  hasSecrets,
  hasSecretsFor,
  isUnsafeEnvName,
  resetEnvState,
  createLogger,
  checkOnMandatoryKeys,
  isPlainObject,
  separator,
  STRATEGIES,
  JSON_VARIABLE,
  SOURCE_VARIABLE,
  SKIPPED_VARIABLE,
  CONFIG_FILES,
  ENV_OPTIONS
}
