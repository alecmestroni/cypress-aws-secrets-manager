// A consumer project set up as the README says, with the plugin installed from the packed tarball.
const { defineConfig } = require('cypress')

module.exports = defineConfig({
  // The README advice for Cypress 15.10 - 15.x: no test may read the secrets through Cypress.env().
  allowCypressEnv: false,
  e2e: {
    supportFile: false,
    async setupNodeEvents(on, config) {
      const { getSecretFromAWS } = require('cypress-aws-secrets-manager')
      config.env = await getSecretFromAWS(config.env, __dirname)
      require('cypress-aws-secrets-manager/tasks')(on, config)
      // Compares in Node, so a failure prints a boolean and never a secret value.
      on('task', {
        matchesExpected(values) {
          const expected = JSON.parse(process.env.E2E_EXPECTED)
          return Object.keys(expected).every((key) => values[key] === expected[key])
        }
      })
      return config
    }
  },
  env: {
    // No AWS_SSO_STRATEGY: the run uses the default, 'multi'.
    E2E_RUN: process.env.E2E_RUN_ID,
    AWS_SECRETS_LOCAL_DIR: 'secrets',
    AWS_SECRET_MANAGER_CONFIG: {
      secretName: process.env.E2E_SECRET_NAME,
      profile: process.env.E2E_PROFILE,
      region: process.env.E2E_REGION
    }
  }
})
