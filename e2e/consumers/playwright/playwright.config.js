const { defineConfig } = require('@playwright/test')

// No browser: the tests only read process.env and the secrets fixture. run.sh runs each spec file alone.
module.exports = defineConfig({
  testDir: './tests',
  workers: 2,
  fullyParallel: true,
  reporter: 'list',
  globalSetup: require.resolve('playwright-aws-secrets-manager/global-setup')
})
