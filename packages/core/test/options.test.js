// resolveOptions: the file, the code and the environment. The file system is real, AWS is not touched.
const fs = require('fs')
const path = require('path')
const { spawnSync } = require('child_process')
const { resolveOptions, CONFIG_FILES, ENV_OPTIONS } = require('..')
const { makeTmp } = require('./helpers')

const base = { secretName: 'from-code', region: 'eu-west-1' }
const dirs = []

const makeDir = (files = {}) => {
  const dir = makeTmp()
  dirs.push(dir)
  for (const [name, content] of Object.entries(files)) fs.writeFileSync(path.join(dir, name), content)
  return dir
}

afterEach(() => {
  for (const dir of dirs.splice(0)) fs.rmSync(dir, { recursive: true, force: true })
})

describe('config file discovery', () => {
  it('lists the four files in their order', () => {
    expect(CONFIG_FILES).toEqual(['aws-secrets.config.js', 'aws-secrets.config.cjs', 'aws-secrets.config.mjs', 'aws-secrets.config.json'])
  })

  it('reads aws-secrets.config.js', async () => {
    const dir = makeDir({ 'aws-secrets.config.js': "module.exports = { secretName: 'js', region: 'r1' }" })
    expect(await resolveOptions({ baseDir: dir })).toMatchObject({ secretName: 'js', region: 'r1', baseDir: dir })
  })

  it('reads aws-secrets.config.cjs', async () => {
    const dir = makeDir({ 'aws-secrets.config.cjs': "module.exports = { secretName: 'cjs', region: 'r2' }" })
    expect(await resolveOptions({ baseDir: dir })).toMatchObject({ secretName: 'cjs' })
  })

  it('reads aws-secrets.config.mjs', () => {
    const dir = makeDir({ 'aws-secrets.config.mjs': "export default { secretName: 'mjs', region: 'r4' }" })
    const run = resolveInChild(dir)
    expect(run.status).toBe(0)
    expect(JSON.parse(run.stdout)).toMatchObject({ secretName: 'mjs', region: 'r4' })
  })

  it('reads aws-secrets.config.json', async () => {
    const dir = makeDir({ 'aws-secrets.config.json': '{ "secretName": "json", "region": "r3" }' })
    expect(await resolveOptions({ baseDir: dir })).toMatchObject({ secretName: 'json' })
  })

  it('takes the first file in the order js, cjs, mjs, json', async () => {
    const dir = makeDir({
      'aws-secrets.config.json': '{ "secretName": "json", "region": "r" }',
      'aws-secrets.config.mjs': "export default { secretName: 'mjs', region: 'r' }",
      'aws-secrets.config.cjs': "module.exports = { secretName: 'cjs', region: 'r' }"
    })
    expect((await resolveOptions({ baseDir: dir })).secretName).toBe('cjs')
  })

  it('accepts a sync function', async () => {
    const dir = makeDir({ 'aws-secrets.config.js': "module.exports = () => ({ secretName: 'fn', region: 'r' })" })
    expect((await resolveOptions({ baseDir: dir })).secretName).toBe('fn')
  })

  it('accepts an async function', async () => {
    const dir = makeDir({ 'aws-secrets.config.js': "module.exports = async () => ({ secretName: 'afn', region: 'r' })" })
    expect((await resolveOptions({ baseDir: dir })).secretName).toBe('afn')
  })

  it('unwraps a default export from a CommonJS value', async () => {
    const dir = makeDir({ 'aws-secrets.config.js': "module.exports = { default: { secretName: 'dflt', region: 'r' } }" })
    expect((await resolveOptions({ baseDir: dir })).secretName).toBe('dflt')
  })

  it('works without a file when the code gives the options', async () => {
    expect(await resolveOptions({ ...base, baseDir: makeDir() }, { env: {} })).toMatchObject(base)
  })

  it('defaults baseDir to process.cwd()', async () => {
    expect((await resolveOptions(base, { env: {} })).baseDir).toBe(process.cwd())
  })

  it('makes a relative baseDir absolute', async () => {
    const dir = makeDir({ 'aws-secrets.config.json': '{ "secretName": "rel", "region": "r" }' })
    const relative = path.relative(process.cwd(), dir)
    const resolved = await resolveOptions({ baseDir: relative }, { env: {} })
    expect(resolved.baseDir).toBe(path.resolve(dir))
    expect(resolved.secretName).toBe('rel')
  })

  it('works when called with no arguments and the environment gives the options', async () => {
    const env = { AWS_SECRETS_NAME: 'n', AWS_SECRETS_REGION: 'r' }
    expect(await resolveOptions(undefined, { env })).toMatchObject({ secretName: 'n', region: 'r', baseDir: process.cwd() })
  })

  it('rejects a file that exports something else', async () => {
    const dir = makeDir({ 'aws-secrets.config.js': 'module.exports = 42' })
    await expect(resolveOptions({ baseDir: dir })).rejects.toThrow(/aws-secrets.config.js.*options object/)
  })

  it('rejects a file whose function returns an array', async () => {
    const dir = makeDir({ 'aws-secrets.config.js': 'module.exports = () => [1]' })
    await expect(resolveOptions({ baseDir: dir })).rejects.toThrow(/options object/)
  })

  it('names the file and the reason when a script throws', async () => {
    const dir = makeDir({ 'aws-secrets.config.js': "throw new Error('boom from file')" })
    await expect(resolveOptions({ baseDir: dir })).rejects.toThrow(/Cannot read the configuration file ".*aws-secrets\.config\.js": boom from file/)
  })

  // V8 quotes this text in its JSON.parse message, so the test fails if that message gets through.
  it('rejects a broken JSON file without quoting its content', async () => {
    const dir = makeDir({ 'aws-secrets.config.json': 'not-json-CANARY' })
    const error = await resolveOptions({ baseDir: dir }).catch((err) => err)
    expect(error.message).toMatch(/Cannot read the configuration file ".*aws-secrets\.config\.json": it is not valid JSON/)
    expect(error.message).not.toContain('CANARY')
  })
})

describe('search in parent folders', () => {
  // The top folder holds .git, so the search never leaves the temporary tree.
  const makeRepo = (rootFiles, ...sub) => {
    const root = makeDir(rootFiles)
    fs.mkdirSync(path.join(root, '.git'))
    const dir = path.join(root, ...sub)
    fs.mkdirSync(dir, { recursive: true })
    return { root, dir }
  }

  it('finds the file in a parent folder, and keeps baseDir', async () => {
    const { dir } = makeRepo({ 'aws-secrets.config.json': JSON.stringify({ secretName: 'up', region: 'r1' }) }, 'tests', 'playwright')
    expect(await resolveOptions({ baseDir: dir }, { env: {} })).toMatchObject({ secretName: 'up', region: 'r1', baseDir: dir })
  })

  it('takes the nearest file', async () => {
    const { root, dir } = makeRepo({ 'aws-secrets.config.json': JSON.stringify({ secretName: 'root', region: 'r1' }) }, 'ui')
    fs.writeFileSync(path.join(root, 'ui', 'aws-secrets.config.json'), JSON.stringify({ secretName: 'ui', region: 'r1' }))
    expect((await resolveOptions({ baseDir: dir }, { env: {} })).secretName).toBe('ui')
  })

  it('stops at the folder that holds .git', async () => {
    const outside = makeDir({ 'aws-secrets.config.json': JSON.stringify({ secretName: 'outside', region: 'r1' }) })
    const repo = path.join(outside, 'repo')
    fs.mkdirSync(path.join(repo, '.git'), { recursive: true })
    await expect(resolveOptions({ baseDir: repo }, { env: {} })).rejects.toThrow('"secretName" is missing. Set it in one of: aws-secrets.config.js')
  })

  it('also stops at a .git file, as a submodule or a worktree has', async () => {
    const outside = makeDir({ 'aws-secrets.config.json': JSON.stringify({ secretName: 'outside', region: 'r1' }) })
    const repo = path.join(outside, 'repo')
    fs.mkdirSync(repo)
    fs.writeFileSync(path.join(repo, '.git'), 'gitdir: elsewhere')
    await expect(resolveOptions({ baseDir: repo }, { env: {} })).rejects.toThrow('"secretName" is missing')
  })

  it('starts a relative path of a parent file from the folder of that file', async () => {
    const file = { secretName: 'up', region: 'r1', localDir: '.secrets', pathToCredentials: 'creds/aws.json' }
    const { root, dir } = makeRepo({ 'aws-secrets.config.json': JSON.stringify(file) }, 'ui')
    expect(await resolveOptions({ baseDir: dir }, { env: {} })).toMatchObject({
      localDir: path.join(root, '.secrets'),
      pathToCredentials: path.join(root, 'creds', 'aws.json'),
      baseDir: dir
    })
  })

  // A variable comes from the command line, so a relative one starts from the current folder, in every process.
  it('keeps an absolute path of a parent file and a relative path from code; a relative variable starts from the current folder', async () => {
    const absolute = path.join(path.parse(process.cwd()).root, 'abs', 'secrets')
    const { dir } = makeRepo({ 'aws-secrets.config.json': JSON.stringify({ secretName: 'up', region: 'r1', localDir: absolute }) }, 'ui')
    expect((await resolveOptions({ baseDir: dir }, { env: {} })).localDir).toBe(absolute)
    expect((await resolveOptions({ baseDir: dir, localDir: 'mine' }, { env: {} })).localDir).toBe('mine')
    expect((await resolveOptions({ baseDir: dir }, { env: { AWS_SECRETS_LOCAL_DIR: 'env-dir' } })).localDir).toBe(path.resolve('env-dir'))
  })

  it('keeps a relative path of a file in baseDir as it is', async () => {
    const { dir } = makeRepo({}, 'here')
    fs.writeFileSync(path.join(dir, 'aws-secrets.config.json'), JSON.stringify({ secretName: 's', region: 'r1', localDir: '.secrets' }))
    expect((await resolveOptions({ baseDir: dir }, { env: {} })).localDir).toBe('.secrets')
  })
})

describe('precedence', () => {
  const file = "module.exports = { secretName: 'file', region: 'file-region', profile: 'file-profile' }"

  it('code beats the file', async () => {
    const dir = makeDir({ 'aws-secrets.config.js': file })
    const out = await resolveOptions({ baseDir: dir, secretName: 'code' }, { env: {} })
    expect(out).toMatchObject({ secretName: 'code', region: 'file-region', profile: 'file-profile' })
  })

  it('the environment beats code and file', async () => {
    const dir = makeDir({ 'aws-secrets.config.js': file })
    const out = await resolveOptions({ baseDir: dir, secretName: 'code' }, { env: { AWS_SECRETS_NAME: 'env' } })
    expect(out.secretName).toBe('env')
  })

  it('an undefined code option does not erase the file value', async () => {
    const dir = makeDir({ 'aws-secrets.config.js': file })
    expect((await resolveOptions({ baseDir: dir, region: undefined }, { env: {} })).region).toBe('file-region')
  })

  it('an empty environment variable is ignored', async () => {
    expect((await resolveOptions(base, { env: { AWS_SECRETS_NAME: '' } })).secretName).toBe('from-code')
  })

  it('keeps an option the core does not know, so a wrapper can read its own', async () => {
    const dir = makeDir({ 'aws-secrets.config.json': '{ "secretName": "s", "region": "r", "override": true }' })
    expect((await resolveOptions({ baseDir: dir }, { env: {} })).override).toBe(true)
  })

  it('reads process.env when no env is given', async () => {
    process.env.AWS_SECRETS_REGION = 'from-process-env'
    try {
      expect((await resolveOptions({ secretName: 's', baseDir: makeDir() })).region).toBe('from-process-env')
    } finally {
      delete process.env.AWS_SECRETS_REGION
    }
  })
})

describe('environment overrides', () => {
  it.each([
    ['AWS_SECRETS_NAME', 'secretName', 'n'],
    ['AWS_SECRETS_REGION', 'region', 'us-east-2'],
    ['AWS_SECRETS_PROFILE', 'profile', 'p'],
    ['AWS_SSO_STRATEGY', 'strategy', 'credentials'],
    ['AWS_SECRETS_LOCAL_DIR', 'localDir', 'cache', path.resolve('cache')]
  ])('%s sets %s', async (variable, key, value, expected = value) => {
    expect(ENV_OPTIONS[variable]).toBe(key)
    expect((await resolveOptions(base, { env: { [variable]: value } }))[key]).toBe(expected)
  })

  it('ENV_LOG_MODE=silent sets silent: true', async () => {
    expect((await resolveOptions(base, { env: { ENV_LOG_MODE: 'silent' } })).silent).toBe(true)
  })

  it('another ENV_LOG_MODE value changes nothing', async () => {
    expect((await resolveOptions({ ...base, silent: false }, { env: { ENV_LOG_MODE: 'verbose' } })).silent).toBe(false)
  })
})

describe('validation', () => {
  it('names a missing secretName and the three places to set it', async () => {
    await expect(resolveOptions({ region: 'r', baseDir: makeDir() }, { env: {} })).rejects.toThrow(
      /"secretName" is missing.*aws-secrets\.config\.js.*aws-secrets\.config\.mjs.*the options passed in code.*AWS_SECRETS_NAME/s
    )
  })

  it('names a missing region and where to set it', async () => {
    await expect(resolveOptions({ secretName: 's', baseDir: makeDir() }, { env: {} })).rejects.toThrow(/"region" is missing.*AWS_SECRETS_REGION/s)
  })

  it.each([[''], ['   '], [null]])('refuses %p as secretName', async (secretName) => {
    await expect(resolveOptions({ ...base, secretName, baseDir: makeDir() }, { env: {} })).rejects.toThrow(/"secretName" is missing/)
  })

  it('names a secretName of the wrong type as such, not as missing', async () => {
    await expect(resolveOptions({ ...base, secretName: 42, baseDir: makeDir() }, { env: {} })).rejects.toThrow('"secretName" must be a text, not a number.')
  })

  it('refuses a blank region', async () => {
    await expect(resolveOptions({ ...base, region: ' \t', baseDir: makeDir() }, { env: {} })).rejects.toThrow(/"region" is missing/)
  })

  it('does not trim the value it accepts', async () => {
    expect((await resolveOptions({ ...base, secretName: ' padded ' }, { env: {} })).secretName).toBe(' padded ')
  })

  it('rejects an unknown strategy, lists the five and names the places', async () => {
    await expect(resolveOptions({ ...base, strategy: 'nope' }, { env: {} })).rejects.toThrow(
      /"strategy".*profile, default, unset, credentials, multi.*"nope".*AWS_SSO_STRATEGY/s
    )
  })

  it.each(['profile', 'default', 'unset', 'credentials', 'multi'])('accepts strategy %s', async (strategy) => {
    expect((await resolveOptions({ ...base, strategy }, { env: {} })).strategy).toBe(strategy)
  })

  it('validates a strategy that comes from the environment', async () => {
    await expect(resolveOptions(base, { env: { AWS_SSO_STRATEGY: 'bad' } })).rejects.toThrow(/"strategy"/)
  })

  it('leaves the strategy unset when nobody sets it', async () => {
    expect(await resolveOptions(base, { env: {} })).not.toHaveProperty('strategy')
  })

  it('does not prefix a core error with a package name', async () => {
    const error = await resolveOptions({ baseDir: makeDir() }, { env: {} }).catch((err) => err)
    expect(error.message.startsWith('"secretName"')).toBe(true)
  })
})

// Jest cannot run import() without a flag, so a child node process loads the file.
function resolveInChild(dir) {
  const code = `require(${JSON.stringify(path.join(__dirname, '..', 'src', 'options.js'))}).resolveOptions({ baseDir: ${JSON.stringify(dir)} }, { env: {} })
    .then((o) => process.stdout.write(JSON.stringify(o)), (e) => { process.stderr.write(e.message); process.exit(1) })`
  return spawnSync(process.execPath, ['-e', code], { encoding: 'utf8' })
}

describe('ES module config file', () => {
  const esm = (file, source) => makeDir({ 'package.json': '{ "type": "module" }', [file]: source })

  it('loads a .js file in a "type": "module" package with an object export', () => {
    const run = resolveInChild(esm('aws-secrets.config.js', "export default { secretName: 'esm', region: 'r' }"))
    expect(run.status).toBe(0)
    expect(JSON.parse(run.stdout)).toMatchObject({ secretName: 'esm', region: 'r' })
  })

  it('loads a file with top-level await, which require() refuses from Node 22.12', () => {
    const run = resolveInChild(esm('aws-secrets.config.js', "const name = await Promise.resolve('tla')\nexport default { secretName: name, region: 'r' }"))
    expect(run.status).toBe(0)
    expect(JSON.parse(run.stdout).secretName).toBe('tla')
  })

  it('loads an async function default export', () => {
    const run = resolveInChild(esm('aws-secrets.config.js', "export default async () => ({ secretName: 'esm-fn', region: 'r' })"))
    expect(JSON.parse(run.stdout).secretName).toBe('esm-fn')
  })

  it('loads an .mjs file with top-level await', () => {
    const run = resolveInChild(makeDir({ 'aws-secrets.config.mjs': "const n = await Promise.resolve('mjs-tla')\nexport default { secretName: n, region: 'r' }" }))
    expect(run.status).toBe(0)
    expect(JSON.parse(run.stdout).secretName).toBe('mjs-tla')
  })

  it('still loads a CommonJS .js file in a "type": "commonjs" package', () => {
    const dir = makeDir({ 'package.json': '{ "type": "commonjs" }', 'aws-secrets.config.js': "module.exports = { secretName: 'cjs', region: 'r' }" })
    expect(JSON.parse(resolveInChild(dir).stdout).secretName).toBe('cjs')
  })
})

describe('the search outside a git repository', () => {
  // The cases below need a temporary folder with no .git and no package.json above it.
  const ancestorsOf = (dir) => {
    const list = []
    for (let current = dir; ; current = path.dirname(current)) {
      list.push(current)
      if (path.dirname(current) === current) return list
    }
  }
  const tmpRoot = fs.realpathSync(require('os').tmpdir())
  const hermetic = !ancestorsOf(tmpRoot).some((dir) => ['.git', 'package.json'].some((name) => fs.existsSync(path.join(dir, name))))
  const itHermetic = hermetic ? it : it.skip
  // A config file that leaves a mark when something runs it.
  const marking = (secretName) => `require('fs').writeFileSync(__dirname + '/RAN', ''); module.exports = { secretName: '${secretName}', region: 'r1' }`

  itHermetic('stops at the nearest folder that holds package.json', async () => {
    const outside = makeDir({ 'aws-secrets.config.js': marking('outside') })
    const project = path.join(outside, 'project')
    fs.mkdirSync(path.join(project, 'tests'), { recursive: true })
    fs.writeFileSync(path.join(project, 'package.json'), '{}')
    await expect(resolveOptions({ baseDir: path.join(project, 'tests') }, { env: {} })).rejects.toThrow('"secretName" is missing')
    expect(fs.existsSync(path.join(outside, 'RAN'))).toBe(false)

    fs.writeFileSync(path.join(project, 'aws-secrets.config.json'), JSON.stringify({ secretName: 'project', region: 'r1' }))
    expect((await resolveOptions({ baseDir: path.join(project, 'tests') }, { env: {} })).secretName).toBe('project')
  })

  itHermetic('without .git or package.json, reads the base folder only, and runs no file above it', async () => {
    const outside = makeDir({ 'aws-secrets.config.js': marking('outside') })
    const dir = path.join(outside, 'sub')
    fs.mkdirSync(dir)
    await expect(resolveOptions({ baseDir: dir }, { env: {} })).rejects.toThrow('"secretName" is missing')
    expect(fs.existsSync(path.join(outside, 'RAN'))).toBe(false)
  })

  it('in a git repository, walks past a package.json up to the folder with .git, as a monorepo needs', async () => {
    const root = makeDir({ 'aws-secrets.config.json': JSON.stringify({ secretName: 'root', region: 'r1' }) })
    fs.mkdirSync(path.join(root, '.git'))
    const app = path.join(root, 'packages', 'web')
    fs.mkdirSync(path.join(app, 'e2e'), { recursive: true })
    fs.writeFileSync(path.join(app, 'package.json'), '{}')
    expect((await resolveOptions({ baseDir: path.join(app, 'e2e') }, { env: {} })).secretName).toBe('root')
  })
})
