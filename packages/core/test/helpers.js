// Shared setup: AWS is mocked, the file system is real, and the console is captured.
const fs = require('fs')
const os = require('os')
const path = require('path')

const config = { secretName: 'team/app', region: 'eu-west-2' }

function captureConsole() {
  const output = []
  for (const method of ['log', 'info', 'warn', 'error']) {
    jest.spyOn(console, method).mockImplementation((...args) => output.push(args.join(' ')))
  }
  return output
}

const makeTmp = () => fs.mkdtempSync(path.join(os.tmpdir(), 'casm-core-'))

const writeJson = (file, value) => {
  fs.mkdirSync(path.dirname(file), { recursive: true })
  fs.writeFileSync(file, typeof value === 'string' ? value : JSON.stringify(value))
}

const failure = (promise) =>
  promise.then(
    () => {
      throw new Error('expected a rejection')
    },
    (err) => err
  )

module.exports = { config, captureConsole, makeTmp, writeJson, failure }
