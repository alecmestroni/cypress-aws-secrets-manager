const path = require('path')
const { loadSecrets } = require('./index')

// Playwright passes the full config. The config file folder is where aws-secrets.config.* lives.
async function globalSetup(config) {
  const baseDir = config?.configFile ? path.dirname(config.configFile) : process.cwd()
  await loadSecrets({ baseDir })
}

module.exports = globalSetup
