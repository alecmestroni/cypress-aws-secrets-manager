const core = require('aws-secrets-manager-core')

const PACKAGE = 'playwright-aws-secrets-manager'
const NOT_LOADED =
  `${PACKAGE}: the secrets are not loaded. The setup did not run in this process or in a parent process. ` +
  "Add import 'playwright-aws-secrets-manager/register' at the top of playwright.config, " +
  "or use globalSetup: require.resolve('playwright-aws-secrets-manager/global-setup')."

// Runs before any AWS read, so a wrong option fails at once and not after the secret loads. null counts as not set,
// as in the core.
const checkOptions = (options) => {
  if (options !== undefined && !core.isPlainObject(options)) throw new Error(`${PACKAGE}: the options must be an object.`)
  const { override, allowUnsafeKeys } = options ?? {}
  if (override != null && typeof override !== 'boolean') throw new Error(`${PACKAGE}: override must be true or false.`)
  const listed = Array.isArray(allowUnsafeKeys) && allowUnsafeKeys.every((key) => typeof key === 'string')
  if (allowUnsafeKeys != null && !listed) throw new Error(`${PACKAGE}: allowUnsafeKeys must be a list of key names, such as ["NODE_OPTIONS"].`)
}

// `override` and `allowUnsafeKeys` belong to this wrapper, so the core never sees them.
const splitOptions = (options) => {
  checkOptions(options)
  const { override, allowUnsafeKeys, ...coreOptions } = options
  return { override: override === true, allowUnsafeKeys: allowUnsafeKeys ?? undefined, coreOptions }
}

// The call names the secret it writes. The environment variables choose the secret that loads, not this one.
const targetOf = (options) => Object.fromEntries(['secretName', 'region'].filter((key) => options?.[key] !== undefined).map((key) => [key, options[key]]))

// The warnings list key names only: a value never leaves the core. A name is quoted, so an empty one shows.
const names = (keys) => keys.map((key) => JSON.stringify(key)).join(', ')

// The values as AWS stores them: a Date becomes its text, and an undefined value inside an object goes.
// An undefined value at the top changes nothing, as in AWS. So the process shows what AWS holds.
const asStored = (values) => JSON.parse(JSON.stringify(Object.fromEntries(Object.entries(values).filter(([, value]) => value !== undefined))))

// The core tells why each key stays out, so each warning gives the advice that can help: override places only
// the keys that a variable of another value blocks.
const ADVICE = {
  unsafe: (list) => `that make programs run code: ${list}. getSecrets() still returns them. To put one in process.env, list it in allowUnsafeKeys.`,
  set: (list) =>
    `not put in process.env: ${list}. A variable of the same name holds another value. getSecrets() still returns them. Use override: true to replace those variables.`,
  invalid: (list) => `not put in process.env: ${list}. Their name or value cannot go in process.env, or the name is reserved. getSecrets() still returns them.`
}
// A reason that a newer core adds gets the general advice, so it never stops the run.
const adviceFor = (reason) => ADVICE[reason] ?? ((list) => `not put in process.env: ${list}. getSecrets() still returns them.`)
const publish = (secrets, { override, allowUnsafeKeys, coreOptions }) => {
  const skipped = new Map()
  const onSkip = (key, reason) => skipped.set(reason, [...(skipped.get(reason) ?? []), key])
  core.publishToEnv(secrets, { override, allowUnsafeKeys, source: coreOptions, onSkip })
  const log = coreOptions.logger ?? console
  // The known reasons first, in a fixed order.
  const reasons = [...new Set([...Object.keys(ADVICE), ...skipped.keys()])].filter((reason) => skipped.has(reason))
  for (const reason of reasons) log.warn(`${PACKAGE}: Skipped ${skipped.get(reason).length} secret key(s) ${adviceFor(reason)(names(skipped.get(reason)))}`)
}

// A reused secret is in the environment already, but this call can ask for more: override, or more unsafe keys.
// It tries again only the keys that the first load skipped, with no warning, so a change made after the load
// stays. The source stays, so the processes that this one starts still reuse the secret.
const republish = (secrets, { override, allowUnsafeKeys, coreOptions }) => {
  if (!override && !allowUnsafeKeys?.length) return
  const source = process.env[core.SOURCE_VARIABLE]
  core.publishToEnv(secrets, { override, allowUnsafeKeys, source: coreOptions, onlySkipped: true })
  if (source === undefined) delete process.env[core.SOURCE_VARIABLE]
  else process.env[core.SOURCE_VARIABLE] = source
}

async function loadSecrets(options) {
  checkOptions(options)
  const { override, allowUnsafeKeys, coreOptions } = splitOptions(await core.resolveOptions(options))
  const secrets = await core.loadSecrets(coreOptions)
  publish(secrets, { override, allowUnsafeKeys, coreOptions })
  return secrets
}

// Waits for a child process, so the next line of a config file, and every test file, can read the secret.
// It reuses the secret that this process or a parent process loaded for the same name and region.
function loadSecretsSync(options) {
  checkOptions(options)
  const reply = core.loadSync(options)
  if (reply.reused) {
    const secrets = core.readSecrets()
    if (secrets && core.isPlainObject(reply.options)) republish(secrets, splitOptions(reply.options))
    return secrets
  }
  const { override, allowUnsafeKeys, coreOptions } = splitOptions(reply.options)
  publish(reply.secrets, { override, allowUnsafeKeys, coreOptions })
  return reply.secrets
}

function getSecrets() {
  const secrets = core.readSecrets()
  if (!secrets) throw new Error(NOT_LOADED)
  return secrets
}

async function updateSecret(values, options) {
  if (!core.isPlainObject(values)) throw new Error(`${PACKAGE}: updateSecret() needs an object of key/value pairs to merge.`)
  checkOptions(options)
  const resolved = { ...(await core.resolveOptions(options)), ...targetOf(options) }
  const { override, allowUnsafeKeys, coreOptions } = splitOptions(resolved)
  const result = await core.updateSecret(coreOptions, values)
  // This process shows the loaded secret, so only an update of that one refreshes it. With nothing loaded,
  // read the stored secret: a partial copy would mislead. Another secret changes in AWS and its local copy only.
  const publishOptions = { override, allowUnsafeKeys, coreOptions }
  const stored = asStored(values)
  if (core.hasSecretsFor(coreOptions)) publish({ ...core.readSecrets(), ...stored }, publishOptions)
  else if (!core.hasSecrets()) publish({ ...(await core.loadSecrets(coreOptions)), ...stored }, publishOptions)
  return result
}

module.exports = { loadSecrets, loadSecretsSync, getSecrets, updateSecret }
