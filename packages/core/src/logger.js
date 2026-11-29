const chalk = require('chalk')

const separator = chalk.grey('\n' + '='.repeat(100) + '\n')

// log prints status lines, always. info prints progress lines, which silent mode hides.
// Warnings and errors always print. A custom logger needs info, warn and error.
function createLogger({ logger, silent = false } = {}) {
  const target = logger ?? console
  const out = typeof target.log === 'function' ? target.log.bind(target) : target.info.bind(target)
  return {
    log: (...args) => out(...args),
    info: (...args) => {
      if (!silent) out(...args)
    },
    warn: (...args) => target.warn(chalk.yellow(...args)),
    error: (...args) => target.error(chalk.red(...args))
  }
}

module.exports = { createLogger, separator }
