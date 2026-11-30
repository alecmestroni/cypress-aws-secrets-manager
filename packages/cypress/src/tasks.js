const path = require('path')
const { updateSecret } = require('./index')

// The folder of the config file is the __dirname that the README passes to getSecretFromAWS. So the task
// writes the local copy that the next run reads, also when --config-file puts the file in a subfolder.
const configFolder = ({ configFile, projectRoot }) =>
  configFile ? path.dirname(path.isAbsolute(configFile) ? configFile : path.join(projectRoot ?? '', configFile)) : projectRoot

module.exports = (on, config, directory = configFolder(config)) => {
  on('task', {
    updateSecret(secretValue) {
      return updateSecret(config.env, secretValue, directory)
    }
  })
}
