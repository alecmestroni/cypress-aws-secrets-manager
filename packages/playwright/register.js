// Import it at the top of playwright.config. Playwright evaluates the config in the runner and again in each
// worker: the runner loads the secret, and each worker reuses the secret it inherited.
require('./index').loadSecretsSync()
