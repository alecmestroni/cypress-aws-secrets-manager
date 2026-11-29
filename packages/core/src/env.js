const { isPlainObject } = require('./validate')

const JSON_VARIABLE = 'AWS_SECRETS_JSON'

let memory
// Keys this package wrote to the environment, with the value written. A later refresh may replace them.
const written = new Map()

// The OS refuses an empty name, a name with "=" and a name with a NUL character.
const isValidName = (key) => key !== '' && !key.includes('=') && !key.includes('\0')

// The messages never quote the content: it holds secrets.
const parseJsonVariable = (raw) => {
  let parsed
  try {
    parsed = JSON.parse(raw)
  } catch {
    throw new Error(`${JSON_VARIABLE} is not valid JSON. Run the setup again in the parent process.`)
  }
  if (!isPlainObject(parsed)) throw new Error(`${JSON_VARIABLE} must hold a JSON object of key/value pairs.`)
  return parsed
}

// Returns the names of the skipped keys, never a value.
function publishToEnv(secrets, { override = false, env = process.env } = {}) {
  if (!isPlainObject(secrets)) throw new Error('The secrets must be an object of key/value pairs.')
  const skipped = []
  for (const [key, value] of Object.entries(secrets)) {
    if (typeof value !== 'string') continue
    const current = env[key]
    const ours = written.has(key) && written.get(key) === current
    if (!isValidName(key) || (current !== undefined && !ours && !override)) {
      skipped.push(key)
      continue
    }
    env[key] = value
    written.set(key, value)
  }
  env[JSON_VARIABLE] = JSON.stringify(secrets)
  memory = secrets
  return skipped
}

// Memory first, then the variable a parent process left. Undefined when neither exists.
function readSecrets({ env = process.env } = {}) {
  if (memory !== undefined) return memory
  const raw = env[JSON_VARIABLE]
  return raw ? parseJsonVariable(raw) : undefined
}

const hasSecrets = ({ env = process.env } = {}) => memory !== undefined || Boolean(env[JSON_VARIABLE])

// Test helper: forgets the memory and the written keys.
function resetEnvState() {
  memory = undefined
  written.clear()
}

module.exports = { publishToEnv, readSecrets, hasSecrets, resetEnvState, JSON_VARIABLE }
