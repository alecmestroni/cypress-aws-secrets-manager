const { isPlainObject } = require('./validate')
const { parseArn, referenceOf, resolvedArnOf, sameSecret, resetResolved } = require('./secret-key')

const JSON_VARIABLE = 'AWS_SECRETS_JSON'
// Names the secret in AWS_SECRETS_JSON, so a child process reuses it only for the same secret.
const SOURCE_VARIABLE = 'AWS_SECRETS_SOURCE'
// The keys that the last publish skipped and that override or allowUnsafeKeys can let in. A reuse tries only
// these again, so it never undoes a change that the process made after the load.
const SKIPPED_VARIABLE = 'AWS_SECRETS_SKIPPED'

let memory

// The OS refuses an empty name, a name with "=" and a name with a NUL character.
const isValidName = (key) => key !== '' && !key.includes('=') && !key.includes('\0')
// This file sets these names itself, so a secret key of the same name would be lost without a word.
// Windows reads names in any case.
const isReservedName = (key) => [JSON_VARIABLE, SOURCE_VARIABLE, SKIPPED_VARIABLE].includes(key.toUpperCase())

// Names that make Node, npm, bash and sh, git or the system loader of a child process run code that the value
// names or holds. Who can write the secret must not run code on every machine that loads it. Other programs read
// other names, so the list cannot be complete. Windows reads names in any case, so the check does too.
const UNSAFE_NAMES = new Set([
  ...['NODE_OPTIONS', 'NODE_PATH', 'BASH_ENV', 'SHELLOPTS', 'BASHOPTS', 'PS4'],
  ...['GIT_SSH', 'GIT_SSH_COMMAND', 'GIT_PROXY_COMMAND', 'GIT_EXTERNAL_DIFF', 'GIT_ASKPASS', 'GIT_EXEC_PATH', 'GIT_TEMPLATE_DIR'],
  // git runs its editor, its pager and its password prompt. EDITOR, VISUAL, PAGER and SSH_ASKPASS are its fallbacks.
  ...['GIT_EDITOR', 'GIT_SEQUENCE_EDITOR', 'GIT_PAGER', 'EDITOR', 'VISUAL', 'PAGER', 'SSH_ASKPASS'],
  ...['PATH', 'LD_PRELOAD', 'LD_LIBRARY_PATH', 'LD_AUDIT']
])
// bash reads BASH_FUNC_<name>%% as a function that replaces the command <name>. GIT_CONFIG_* adds git settings.
// npm reads each npm_config_* name as a setting, with - or _ in the rest: node-options and script-shell run code.
const UNSAFE_PREFIXES = ['DYLD_', 'BASH_FUNC_', 'GIT_CONFIG', 'NPM_CONFIG_']
const isUnsafeEnvName = (key) => {
  const name = key.toUpperCase()
  return UNSAFE_NAMES.has(name) || UNSAFE_PREFIXES.some((prefix) => name.startsWith(prefix))
}

const checkAllowList = (allowUnsafeKeys) => {
  const valid = allowUnsafeKeys === undefined || (Array.isArray(allowUnsafeKeys) && allowUnsafeKeys.every((key) => typeof key === 'string'))
  if (!valid) throw new Error('allowUnsafeKeys must be a list of key names, such as ["NODE_OPTIONS"].')
  return new Set(allowUnsafeKeys)
}

// process.env holds text only. A number or a boolean gives its text, an object or an array its JSON,
// as `jq tostring` does. null has no text, so it stays out.
const toEnvValue = (value) => {
  if (typeof value === 'string') return value
  if (typeof value === 'number' || typeof value === 'boolean') return String(value)
  if (value !== null && typeof value === 'object') return JSON.stringify(value)
  return undefined
}

// A name gives [region, name], and [region, name, ARN] once AWS gave its ARN. An ARN gives [region, null, ARN], and
// [region, null, ARN, ARN as written] when AWS gave another ARN. Undefined when the source names no secret.
const sourceId = (source) => {
  const reference = referenceOf(source)
  if (!reference) return undefined
  if (reference.name === undefined) {
    const id = [parseArn(reference.arn)?.region ?? null, null, reference.arn]
    return JSON.stringify(reference.written === reference.arn ? id : [...id, reference.written])
  }
  return JSON.stringify(reference.arn ? [reference.region, reference.name, reference.arn] : [reference.region, reference.name])
}

// The secret that a process published, from its variable. A name without its ARN takes the ARN that AWS gave
// to this process for it. Undefined for any other text.
const publishedReference = (env = process.env) => {
  let parsed
  try {
    parsed = JSON.parse(env[SOURCE_VARIABLE] ?? '')
  } catch {
    return undefined
  }
  if (!Array.isArray(parsed)) return undefined
  const [region, name, arn, written] = parsed
  const known = typeof arn === 'string' ? arn : undefined
  if (typeof region === 'string' && typeof name === 'string') return { region, name, arn: known ?? resolvedArnOf({ secretName: name, region }) }
  if (name !== null || !known) return undefined
  return { arn: known, written: typeof written === 'string' && parseArn(written) ? written : known }
}

const parsesToObject = (raw) => {
  try {
    return isPlainObject(JSON.parse(raw ?? ''))
  } catch {
    return false
  }
}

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
  return parsesToObject(env[JSON_VARIABLE]) ? JSON.parse(env[JSON_VARIABLE]) : undefined
}

// The key names in the variable of the last publish. An empty list for any other text.
const skippedBefore = (env) => {
  try {
    const parsed = JSON.parse(env[SKIPPED_VARIABLE] ?? '[]')
    return Array.isArray(parsed) ? parsed.filter((key) => typeof key === 'string') : []
  } catch {
    return []
  }
}

// A variable that still holds the value published last is ours, so a refresh may replace it.
// A variable that already holds the same text is no conflict. Returns the skipped key names, never a value.
// An unsafe name goes in only when allowUnsafeKeys lists it. onSkip(key, reason) tells why a key stays out.
function publishToEnv(secrets, { override = false, env = process.env, source, allowUnsafeKeys, onSkip, onlySkipped = false } = {}) {
  if (!isPlainObject(secrets)) throw new Error('The secrets must be an object of key/value pairs.')
  const allowed = checkAllowList(allowUnsafeKeys)
  // Checked before the first variable changes, so a wrong option leaves the environment as it was.
  // null is no callback, as in 1.0.3.
  if (onSkip != null && typeof onSkip !== 'function') throw new Error('onSkip must be a function, such as (key, reason) => {}.')
  const previous = lastPublished(env)
  // A reuse tries again only the keys that the last publish skipped. It leaves the others as the process has them.
  const retry = onlySkipped === true ? new Set(skippedBefore(env)) : undefined
  const skipped = []
  // The keys that another override or allowUnsafeKeys can let in. No option lets in an invalid key.
  const waiting = []
  for (const [key, raw] of Object.entries(secrets)) {
    if (retry && !retry.has(key)) continue
    const value = toEnvValue(raw)
    // Own names only: process.env inherits toString and constructor, which no variable holds.
    const current = Object.hasOwn(env, key) ? env[key] : undefined
    const published = toEnvValue(previous?.[key])
    const ours = published !== undefined && published === current
    if (value === undefined) {
      // null removes a variable that still holds the value published last. A variable you set yourself stays.
      if (ours && isValidName(key) && !isReservedName(key)) delete env[key]
      continue
    }
    const blocked = isUnsafeEnvName(key) && !allowed.has(key)
    // The OS cuts a value at a NUL character, so such a value is skipped, never cut. Only 'set' yields to override.
    const invalid = !isValidName(key) || isReservedName(key) || value.includes('\0')
    const set = current !== undefined && current !== value && !ours && !override
    const reason = (invalid && 'invalid') || (blocked && 'unsafe') || (set && 'set')
    if (reason) {
      skipped.push(key)
      if (reason !== 'invalid') waiting.push(key)
      onSkip?.(key, reason)
      continue
    }
    env[key] = value
  }
  env[JSON_VARIABLE] = JSON.stringify(secrets)
  if (waiting.length) env[SKIPPED_VARIABLE] = JSON.stringify(waiting)
  else delete env[SKIPPED_VARIABLE]
  // Without a source, a child process cannot know which secret the variable holds, so it reuses nothing.
  const id = sourceId(source)
  if (id) env[SOURCE_VARIABLE] = id
  else delete env[SOURCE_VARIABLE]
  memory = secrets
  return skipped
}

// True when this process or a parent process published the same secret: see sameSecret().
function hasSecretsFor(source, { env = process.env } = {}) {
  if (!sameSecret(referenceOf(source), publishedReference(env))) return false
  return memory !== undefined || parsesToObject(env[JSON_VARIABLE])
}

// The object parsed last from the variable, so each read in a worker returns the same object.
let parsedVariable

// Memory first, then the variable a parent process left. Undefined when neither exists.
function readSecrets({ env = process.env } = {}) {
  if (memory !== undefined) return memory
  const raw = env[JSON_VARIABLE]
  if (!raw) return undefined
  if (parsedVariable?.raw !== raw) parsedVariable = { raw, secrets: parseJsonVariable(raw) }
  return parsedVariable.secrets
}

// The same test as readSecrets(), which throws on a variable that does not hold a JSON object.
const hasSecrets = ({ env = process.env } = {}) => memory !== undefined || parsesToObject(env[JSON_VARIABLE])

// Test helper: forgets the memory and the ARNs that AWS gave, as a new process would.
function resetEnvState() {
  memory = undefined
  parsedVariable = undefined
  resetResolved()
}

module.exports = {
  publishToEnv,
  readSecrets,
  hasSecrets,
  hasSecretsFor,
  publishedReference,
  resetEnvState,
  toEnvValue,
  isUnsafeEnvName,
  JSON_VARIABLE,
  SOURCE_VARIABLE,
  SKIPPED_VARIABLE
}
