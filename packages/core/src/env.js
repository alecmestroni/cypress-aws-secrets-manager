const { isPlainObject } = require('./validate')

const JSON_VARIABLE = 'AWS_SECRETS_JSON'

let memory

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

// The secret published last: the memory, or the variable that a parent process left.
// A worker process starts with no memory, but it inherits the variable.
const lastPublished = (env) => {
  if (memory !== undefined) return memory
  try {
    const parsed = JSON.parse(env[JSON_VARIABLE] ?? '')
    return isPlainObject(parsed) ? parsed : undefined
  } catch {
    return undefined
  }
}

// A variable that still holds the value published last is ours, so a refresh may replace it.
// Returns the names of the skipped keys, never a value.
function publishToEnv(secrets, { override = false, env = process.env } = {}) {
  if (!isPlainObject(secrets)) throw new Error('The secrets must be an object of key/value pairs.')
  const previous = lastPublished(env)
  const skipped = []
  for (const [key, value] of Object.entries(secrets)) {
    if (typeof value !== 'string') continue
    const current = env[key]
    const ours = typeof previous?.[key] === 'string' && previous[key] === current
    if (!isValidName(key) || (current !== undefined && !ours && !override)) {
      skipped.push(key)
      continue
    }
    env[key] = value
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

// Test helper: forgets the memory, as a new process would.
function resetEnvState() {
  memory = undefined
}

module.exports = { publishToEnv, readSecrets, hasSecrets, resetEnvState, JSON_VARIABLE }
