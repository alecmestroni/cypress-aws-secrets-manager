const { createLogger, separator } = require('./src/logger')
const { STRATEGIES, checkOnMandatoryKeys, isPlainObject } = require('./src/validate')

// The AWS SDK loads on the first call: a test worker that only reads the environment never loads it.
const aws = () => require('./src/aws')

async function loadSecrets(options) {
  return aws().loadSecrets(options)
}

async function updateSecret(options, values) {
  return aws().updateSecret(options, values)
}

module.exports = { loadSecrets, updateSecret, createLogger, checkOnMandatoryKeys, isPlainObject, separator, STRATEGIES }
