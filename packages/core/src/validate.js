// The colors follow stderr, where the core logger writes.
const chalk = require('chalk').stderr
const { createLogger, separator } = require('./logger')

const STRATEGIES = Object.freeze(['profile', 'default', 'unset', 'credentials', 'multi'])
const REQUIRED_OPTIONS = ['secretName', 'region']

// The tag tells a Map, a Date or an array from an object, also for an object of another realm (a vm context).
const isPlainObject = (value) => Object.prototype.toString.call(value) === '[object Object]'

// Names the kind of a wrong value, never the value: an option can sit next to credentials.
const kindOf = (value) => {
  if (Array.isArray(value)) return 'a list'
  const type = typeof value
  return `${/^[aeiou]/.test(type) ? 'an' : 'a'} ${type}`
}

// A text, a number or a boolean shows as it is. A list or an object shows its kind: its text would hide what it is.
const shownStrategy = (value) => (value !== null && ['object', 'function'].includes(typeof value) ? kindOf(value) : `"${String(value)}"`)

// AWS region names hold lowercase letters, digits and hyphens. A wrong case or an underscore fails in AWS with a
// login or signature error, which hides the cause. The text of a region is no secret, so the message quotes it.
const REGION = /^[a-z0-9]+(-[a-z0-9]+)*$/
const regionError = (region) => (REGION.test(region) ? undefined : `"region" must be an AWS region name, such as eu-west-1, not ${JSON.stringify(region)}`)

// The options that hold a text, when they are set. false turns one off, as in 1.0.1: Cypress gives false for
// --env AWS_SECRETS_LOCAL_DIR=false, and JavaScript for `ci && '.secrets'`. A strategy gets its own message.
const TEXT_OPTIONS = Object.freeze(['secretName', 'region', 'profile', 'kmsKeyId', 'pathToCredentials', 'localDir', 'baseDir'])
const withoutOff = (options) => Object.fromEntries(Object.entries(options).filter(([key, value]) => !(value === false && TEXT_OPTIONS.includes(key))))

// The core writes the progress lines to info, else to log, and the warnings and the errors to their own methods.
const isLogger = (value) =>
  (typeof value === 'object' || typeof value === 'function') &&
  value !== null &&
  [value.info, value.log].some((method) => typeof method === 'function') &&
  typeof value.warn === 'function' &&
  typeof value.error === 'function'

// Returns the message for the first option of the wrong type, or undefined. null counts as not set.
const wrongType = (options) => {
  for (const key of TEXT_OPTIONS) {
    const value = options[key]
    if (value != null && value !== false && typeof value !== 'string') return `"${key}" must be a text, not ${kindOf(value)}`
  }
  for (const key of ['silent', 'override']) {
    const value = options[key]
    if (value != null && typeof value !== 'boolean') return `"${key}" must be true or false, not ${kindOf(value)}`
  }
  const keys = options.allowUnsafeKeys
  if (keys != null && !(Array.isArray(keys) && keys.every((key) => typeof key === 'string'))) {
    return '"allowUnsafeKeys" must be a list of key names, such as ["NODE_OPTIONS"]'
  }
  if (options.logger != null && !isLogger(options.logger)) {
    return '"logger" must be an object with info (or log), warn and error functions, such as console'
  }
  return undefined
}

// Windows editors can start a UTF-8 file with a byte order mark. require() drops it; JSON.parse fails on it.
const stripBom = (text) => (text.charCodeAt(0) === 0xfeff ? text.slice(1) : text)

// Set on an error whose block this file printed already, so a caller does not print it again.
// A registered symbol: the wrappers read it with the same Symbol.for() key.
const REPORTED = Symbol.for('aws-secrets-manager-core.reported')

// AWS errors keep their name, because it says what failed. A plain Error does not need it.
const reasonOf = (problem) => {
  if (!(problem instanceof Error)) return String(problem)
  return problem.name && problem.name !== 'Error' ? `${problem.name}: ${problem.message}` : problem.message
}

function throwException(log, problem, title = 'Incorrect plugin configuration!') {
  if (problem?.[REPORTED]) throw problem
  let message = reasonOf(problem)
  if (problem?.name === 'ExpiredTokenException') {
    message += " or maybe the environment not configured correctly to use the 'unset' strategy"
  }
  log.error(`\n⚠️  ${title}`)
  log.error('ERROR: ' + message)
  log.log(separator)
  throw Object.defineProperty(new Error(message), REPORTED, { value: true })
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

// Returns the options without the settings that false turns off, so the rest of the core sees them as not set.
function validateOptions(input) {
  if (!isPlainObject(input)) {
    throw new Error('The options must be an object')
  }
  const typeError = wrongType(input)
  if (typeError) throw new Error(`${typeError}.`)
  const options = withoutOff(input)
  checkOnMandatoryKeys(options, REQUIRED_OPTIONS, createLogger(options))
  const badRegion = regionError(options.region)
  if (badRegion) throw new Error(`${badRegion}.`)
  const strategy = options.strategy ?? 'multi'
  if (!STRATEGIES.includes(strategy)) {
    const shown = shownStrategy(strategy)
    throw new Error(`Invalid strategy${shown.startsWith('"') ? ` ${shown}` : `: ${shown}`}. Use one of: ${STRATEGIES.join(', ')}.`)
  }
  return options
}

module.exports = {
  STRATEGIES,
  REPORTED,
  TEXT_OPTIONS,
  isPlainObject,
  stripBom,
  checkOnMandatoryKeys,
  validateOptions,
  throwException,
  reasonOf,
  wrongType,
  withoutOff,
  regionError,
  shownStrategy
}
