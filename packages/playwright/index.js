const core = require('aws-secrets-manager-core')

const PACKAGE = 'playwright-aws-secrets-manager'
const NOT_LOADED =
  `${PACKAGE}: the secrets are not loaded. The setup did not run in this process or in a parent process. ` +
  "Add import 'playwright-aws-secrets-manager/register' at the top of playwright.config, " +
  "or use globalSetup: require.resolve('playwright-aws-secrets-manager/global-setup')."

// `override` and `allowUnsafeKeys` belong to this wrapper, so the core never sees them.
const splitOptions = ({ override, allowUnsafeKeys, ...coreOptions }) => ({ override: override === true, allowUnsafeKeys, coreOptions })

// The warnings list key names only: a value never leaves the core.
const publish = (secrets, { override, allowUnsafeKeys, coreOptions }) => {
  const skipped = core.publishToEnv(secrets, { override, allowUnsafeKeys, source: coreOptions })
  const log = coreOptions.logger ?? console
  const unsafe = skipped.filter((key) => core.isUnsafeEnvName(key) && !allowUnsafeKeys?.includes(key))
  const others = skipped.filter((key) => !unsafe.includes(key))
  if (unsafe.length > 0) {
    log.warn(
      `${PACKAGE}: Skipped ${unsafe.length} secret key(s) that make programs run code: ${unsafe.join(', ')}. ` +
        'getSecrets() still returns them. To put one in process.env, list it in allowUnsafeKeys.'
    )
  }
  if (others.length > 0) {
    log.warn(
      `${PACKAGE}: Skipped ${others.length} secret key(s) not put in process.env: ${others.join(', ')}. ` +
        'They already exist or are not valid variable names. Use override: true to replace existing ones.'
    )
  }
}

async function loadSecrets(options) {
  const { override, allowUnsafeKeys, coreOptions } = splitOptions(await core.resolveOptions(options))
  const secrets = await core.loadSecrets(coreOptions)
  publish(secrets, { override, allowUnsafeKeys, coreOptions })
  return secrets
}

// Waits for a child process, so the next line of a config file, and every test file, can read the secret.
// It reuses the secret that this process or a parent process loaded for the same name and region.
function loadSecretsSync(options) {
  const reply = core.loadSync(options)
  if (reply.reused) return core.readSecrets()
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
  const { override, allowUnsafeKeys, coreOptions } = splitOptions(await core.resolveOptions(options))
  const result = await core.updateSecret(coreOptions, values)
  // This process shows the loaded secret, so only an update of that one refreshes it. With nothing loaded,
  // read the stored secret: a partial copy would mislead. Another secret changes in AWS and its local copy only.
  const publishOptions = { override, allowUnsafeKeys, coreOptions }
  if (core.hasSecretsFor(coreOptions)) publish({ ...core.readSecrets(), ...values }, publishOptions)
  else if (!core.hasSecrets()) publish({ ...(await core.loadSecrets(coreOptions)), ...values }, publishOptions)
  return result
}

module.exports = { loadSecrets, loadSecretsSync, getSecrets, updateSecret }
