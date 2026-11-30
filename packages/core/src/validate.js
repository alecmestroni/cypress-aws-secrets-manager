// The colors follow stderr, where the core logger writes.
const chalk = require('chalk').stderr
const { createLogger, separator } = require('./logger')

const STRATEGIES = Object.freeze(['profile', 'default', 'unset', 'credentials', 'multi'])
const REQUIRED_OPTIONS = ['secretName', 'region']

const isPlainObject = (value) => value !== null && typeof value === 'object' && !Array.isArray(value)

// AWS errors keep their name, because it says what failed. A plain Error does not need it.
const reasonOf = (problem) => {
  if (!(problem instanceof Error)) return String(problem)
  return problem.name && problem.name !== 'Error' ? `${problem.name}: ${problem.message}` : problem.message
}

function throwException(log, problem, title = 'Incorrect plugin configuration!') {
  let message = reasonOf(problem)
  if (problem?.name === 'ExpiredTokenException') {
    message += " or maybe the environment not configured correctly to use the 'unset' strategy"
  }
  log.error(`\n⚠️  ${title}`)
  log.error('ERROR: ' + message)
  log.log(separator)
  throw new Error(message)
}

// Prints key names only: the object can hold credentials.
function checkOnMandatoryKeys(objectToControl, mandatoryKeys, log = createLogger()) {
  const missingProperties = mandatoryKeys.filter((property) => !objectToControl?.[property])
  if (missingProperties.length === 0) return
  log.log(chalk.red('ConfigurationError!\n') + chalk.yellow('The object MUST contain these mandatory properties: ') + chalk.white(mandatoryKeys))
  log.log(chalk.green('\nPassed keys: ') + JSON.stringify(Object.keys(objectToControl ?? {})))
  log.log(chalk.red('\nMissing: ') + JSON.stringify(missingProperties, null, 1))
  throwException(log, 'The object MUST contain these mandatory properties: ' + mandatoryKeys)
}

function validateOptions(options) {
  if (!isPlainObject(options)) {
    throw new Error('The options must be an object')
  }
  checkOnMandatoryKeys(options, REQUIRED_OPTIONS, createLogger(options))
  const strategy = options.strategy ?? 'multi'
  if (!STRATEGIES.includes(strategy)) {
    throw new Error(`Invalid strategy "${strategy}". Use one of: ${STRATEGIES.join(', ')}.`)
  }
}

module.exports = { STRATEGIES, isPlainObject, checkOnMandatoryKeys, validateOptions, throwException, reasonOf }
