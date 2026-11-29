const { loadSecrets } = require('./index')

// Mocha runs this once, in the main process, before it starts any worker.
async function mochaGlobalSetup() {
  await loadSecrets()
}

module.exports = { mochaGlobalSetup }
