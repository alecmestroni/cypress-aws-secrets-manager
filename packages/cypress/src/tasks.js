const { updateSecret } = require('./utils')

// projectRoot is the folder of cypress.config.js: the base for pathToCredentials and AWS_SECRETS_LOCAL_DIR.
module.exports = (on, config) => {
  on('task', {
    updateSecret(secretValue) {
      return updateSecret(config.env, secretValue, config.projectRoot)
    }
  })
}
