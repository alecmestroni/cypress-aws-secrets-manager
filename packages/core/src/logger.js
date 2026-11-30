// The colors follow stderr, the stream the lines go to.
const chalk = require('chalk').stderr

const separator = chalk.grey('\n' + '='.repeat(100) + '\n')

// Every line goes to stderr: stdout belongs to the runner, which can print a JSON report there.
// It reads console at each call, so a test can spy on it.
const toStderr = {
  log: (...args) => console.error(...args),
  warn: (...args) => console.warn(...args),
  error: (...args) => console.error(...args)
}

// log prints status lines, always. info prints progress lines, which silent mode hides.
// Warnings and errors always print. A custom logger needs info, warn and error.
function createLogger({ logger, silent = false } = {}) {
  const target = logger ?? toStderr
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
