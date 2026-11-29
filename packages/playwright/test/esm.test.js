const { spawnSync } = require('child_process')
const path = require('path')

describe('named imports from an ES module', () => {
  it('finds loadSecrets, getSecrets and updateSecret in index.js', () => {
    const file = path.join(__dirname, '..', 'index.js')
    const script = `import { loadSecrets, getSecrets, updateSecret } from ${JSON.stringify(file)}; console.log(typeof loadSecrets, typeof getSecrets, typeof updateSecret)`
    const result = spawnSync(process.execPath, ['--input-type=module', '-e', script], { encoding: 'utf8' })
    expect(result.status).toBe(0)
    expect(result.stdout.trim()).toBe('function function function')
  })

  it('imports global-setup as a default function', () => {
    const file = path.join(__dirname, '..', 'global-setup.js')
    const script = `import setup from ${JSON.stringify(file)}; console.log(typeof setup)`
    const result = spawnSync(process.execPath, ['--input-type=module', '-e', script], { encoding: 'utf8' })
    expect(result.status).toBe(0)
    expect(result.stdout.trim()).toBe('function')
  })
})
