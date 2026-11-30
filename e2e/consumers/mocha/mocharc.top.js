// The register goes first, before dotenv. dotenv never replaces a variable that exists,
// so a stale value in the env file cannot hide the fresh secret.
require('mocha-aws-secrets-manager/register')
require('dotenv').config({ path: 'stale.env', quiet: true })

// The config file itself reads the secret on the next line.
const fail = (what) => {
  throw new Error(`mocharc.top.js: ${what}`)
}
if (process.env.E2E_USER !== 'mocha-user') fail('the secret is not in process.env')
if (process.env.E2E_TOKEN !== 'mocha-fake-token') fail('the stale env file value won over the secret')
if (process.env.E2E_PLAIN !== 'from-dotenv') fail('dotenv did not load the env file')

module.exports = { spec: ['test/serial.spec.js'] }
