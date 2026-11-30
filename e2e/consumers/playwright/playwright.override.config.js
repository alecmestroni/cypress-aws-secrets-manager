const { loadSecretsSync } = require('playwright-aws-secrets-manager')
const { defineConfig } = require('@playwright/test')

// override: true in the config, which Playwright evaluates again in each worker: each worker reuses the secret.
// The global setup changes process.env after the load, as for a server that it starts.
loadSecretsSync({ override: true })

module.exports = defineConfig({
  testDir: './tests',
  workers: 2,
  fullyParallel: true,
  reporter: 'list',
  globalSetup: require.resolve('./change-after-load.js')
})
