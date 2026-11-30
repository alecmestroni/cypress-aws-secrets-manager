const { defineConfig } = require('@playwright/test')

// The other way to load: a global setup. The config file itself cannot read the secret then.
// No browser: the tests only read process.env and the secrets fixture.
module.exports = defineConfig({
  testDir: './tests',
  workers: 2,
  fullyParallel: true,
  reporter: 'list',
  globalSetup: require.resolve('playwright-aws-secrets-manager/global-setup')
})
