const path = require('path')
const core = require('aws-secrets-manager-core')
const { loadSecrets } = require('./index')

// Playwright passes the full config. The search for aws-secrets.config.* starts in the config file folder.
// When the config imported the register, the secret is loaded already, and the setup calls nothing.
async function globalSetup(config) {
  const baseDir = config?.configFile ? path.dirname(config.configFile) : process.cwd()
  if (core.hasSecretsFor(await core.resolveOptions({ baseDir }))) return
  await loadSecrets({ baseDir })
}

module.exports = globalSetup
