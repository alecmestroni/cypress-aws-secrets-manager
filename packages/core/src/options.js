const fs = require('fs')
const path = require('path')
const { pathToFileURL } = require('url')
const { STRATEGIES, isPlainObject } = require('./validate')

// The first file found wins. A .mjs file loads through import().
const CONFIG_FILES = Object.freeze([
  'aws-secrets.config.js',
  'aws-secrets.config.cjs',
  'aws-secrets.config.mjs',
  'aws-secrets.config.json'
])

// Environment variable -> option. The environment wins, so CI can change a value on the command line.
const ENV_OPTIONS = Object.freeze({
  AWS_SECRETS_NAME: 'secretName',
  AWS_SECRETS_REGION: 'region',
  AWS_SECRETS_PROFILE: 'profile',
  AWS_SSO_STRATEGY: 'strategy',
  AWS_SECRETS_LOCAL_DIR: 'localDir'
})

// require() cannot load an ES module before Node 22.12, nor one with top-level await after it.
const IMPORT_INSTEAD = new Set(['ERR_REQUIRE_ESM', 'ERR_REQUIRE_ASYNC_MODULE'])

// Every message names the places where the value can be set, so the reader knows where to fix it.
const placesFor = (key) => {
  const variable = Object.keys(ENV_OPTIONS).find((name) => ENV_OPTIONS[name] === key)
  const places = [`${CONFIG_FILES.join(', ')} in the base folder`, 'the options passed to loadSecrets()']
  if (variable) places.push(`the environment variable ${variable}`)
  return places.join('; ')
}

// An undefined value must not hide the value of a lower layer.
const defined = (object) => Object.fromEntries(Object.entries(object ?? {}).filter(([, value]) => value !== undefined))

const findConfigFile = (baseDir) => {
  const name = CONFIG_FILES.find((file) => fs.existsSync(path.join(baseDir, file)))
  return name ? path.join(baseDir, name) : undefined
}

const loadScript = async (filePath) => {
  try {
    return require(filePath)
  } catch (err) {
    if (!IMPORT_INSTEAD.has(err?.code)) throw err
    return import(pathToFileURL(filePath).href)
  }
}

// An ES module namespace has a `default` key. A CommonJS value that looks the same is unwrapped too.
const unwrapDefault = (value) => (isPlainObject(value) && 'default' in value ? value.default : value)

const readConfigFile = async (filePath) => {
  const isJson = filePath.endsWith('.json')
  let exported
  try {
    if (isJson) {
      exported = JSON.parse(fs.readFileSync(filePath, 'utf8'))
    } else {
      exported = unwrapDefault(await loadScript(filePath))
      if (typeof exported === 'function') exported = await exported()
    }
  } catch (err) {
    // The V8 text of a JSON.parse error quotes the file, so it gets a fixed reason.
    const reason = isJson && err?.name === 'SyntaxError' ? 'it is not valid JSON' : (err?.message ?? 'unknown error')
    throw new Error(`Cannot read the configuration file "${filePath}": ${reason}`)
  }
  if (!isPlainObject(exported)) {
    throw new Error(`The configuration file "${filePath}" must export an options object, or a function that returns one`)
  }
  return exported
}

const readEnvOptions = (env) => {
  const options = {}
  for (const [variable, key] of Object.entries(ENV_OPTIONS)) {
    if (env[variable]) options[key] = env[variable]
  }
  if (env.ENV_LOG_MODE === 'silent') options.silent = true
  return options
}

const validate = (options) => {
  for (const key of ['secretName', 'region']) {
    if (typeof options[key] !== 'string' || !options[key].trim()) {
      throw new Error(`"${key}" is missing. Set it in one of: ${placesFor(key)}.`)
    }
  }
  if (options.strategy !== undefined && !STRATEGIES.includes(options.strategy)) {
    throw new Error(`"strategy" must be one of ${STRATEGIES.join(', ')}, not "${options.strategy}". Set it in one of: ${placesFor('strategy')}.`)
  }
}

// Order, lowest first: the file, the options passed in code, the environment.
async function resolveOptions(options = {}, { env = process.env } = {}) {
  const baseDir = path.resolve(options?.baseDir ?? process.cwd())
  const filePath = findConfigFile(baseDir)
  const fromFile = filePath ? await readConfigFile(filePath) : {}
  const resolved = { ...defined(fromFile), ...defined(options), ...readEnvOptions(env), baseDir }
  validate(resolved)
  return resolved
}

module.exports = { resolveOptions, CONFIG_FILES, ENV_OPTIONS }
