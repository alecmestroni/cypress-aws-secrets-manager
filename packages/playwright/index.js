const core = require('aws-secrets-manager-core')

const PACKAGE = 'playwright-aws-secrets-manager'
const NOT_LOADED =
  `${PACKAGE}: the secrets are not loaded. The setup did not run in this process or in a parent process. ` +
  "Register it with globalSetup: require.resolve('playwright-aws-secrets-manager/global-setup') in playwright.config, " +
  'or call loadSecrets() in your own global setup.'

// `override` belongs to this wrapper, so the core never sees it.
const splitOptions = ({ override, ...coreOptions }) => ({ override: override === true, coreOptions })

// The warning lists key names only: a value never leaves the core.
const publish = (secrets, { override, coreOptions }) => {
  const skipped = core.publishToEnv(secrets, { override })
  if (skipped.length > 0) {
    const log = coreOptions.logger ?? console
    log.warn(
      `${PACKAGE}: Skipped ${skipped.length} secret key(s) not put in process.env: ${skipped.join(', ')}. ` +
        'They already exist or are not valid variable names. Use override: true to replace existing ones.'
    )
  }
}

async function loadSecrets(options) {
  const { override, coreOptions } = splitOptions(await core.resolveOptions(options))
  const secrets = await core.loadSecrets(coreOptions)
  publish(secrets, { override, coreOptions })
  return secrets
}

function getSecrets() {
  const secrets = core.readSecrets()
  if (!secrets) throw new Error(NOT_LOADED)
  return secrets
}

async function updateSecret(values, options) {
  if (!core.isPlainObject(values)) throw new Error(`${PACKAGE}: updateSecret() needs an object of key/value pairs to merge.`)
  const { override, coreOptions } = splitOptions(await core.resolveOptions(options))
  const result = await core.updateSecret(coreOptions, values)
  // The core merges. Without a loaded secret, read the stored one: a partial copy would mislead.
  const current = core.hasSecrets() ? core.readSecrets() : await core.loadSecrets(coreOptions)
  publish({ ...current, ...values }, { override, coreOptions })
  return result
}

module.exports = { loadSecrets, getSecrets, updateSecret }
