// override: true in the call. Mocha requires this file in the main process and again in each worker of --parallel,
// so each worker reuses the secret. The global setup runs once, in the main process, after the load.
require('mocha-aws-secrets-manager').loadSecretsSync({ override: true })

exports.mochaGlobalSetup = () => {
  process.env.E2E_USER = 'from-global-setup'
  delete process.env.E2E_TOKEN
}
