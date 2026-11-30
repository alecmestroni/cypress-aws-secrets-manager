const { spawnSync } = require('child_process')
const path = require('path')
const { pathToFileURL } = require('url')

// An import takes a URL. A Windows path such as C:\... is not one, so the file goes in as a file URL.
const specifier = (file) => JSON.stringify(pathToFileURL(path.join(__dirname, '..', file)).href)

// Runs an ES module script. A failure shows the error of Node, not only the exit code.
const runModule = (script) => {
  const result = spawnSync(process.execPath, ['--input-type=module', '-e', script], { encoding: 'utf8' })
  if (result.status !== 0) throw new Error(`exit ${result.status}\n${result.stderr}`)
  return result.stdout.trim()
}

describe('named imports from an ES module', () => {
  it('finds loadSecrets, loadSecretsSync, getSecrets and updateSecret in index.js', () => {
    const script = `import { loadSecrets, loadSecretsSync, getSecrets, updateSecret } from ${specifier('index.js')}; console.log(typeof loadSecrets, typeof loadSecretsSync, typeof getSecrets, typeof updateSecret)`
    expect(runModule(script)).toBe('function function function function')
  })

  it('imports global-setup as a default function', () => {
    expect(runModule(`import setup from ${specifier('global-setup.js')}; console.log(typeof setup)`)).toBe('function')
  })
})
