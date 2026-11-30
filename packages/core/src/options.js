const fs = require('fs')
const path = require('path')
const { STRATEGIES, TEXT_OPTIONS, isPlainObject, stripBom, wrongType, withoutOff, regionError, shownStrategy } = require('./validate')
const { loadModule } = require('./load-module')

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

// Every message names the places where the value can be set, so the reader knows where to fix it. The folders
// are the ones that the search read: it stops at searchTop(), also when a parent folder holds a file.
const placesFor = (key, { baseDir, top }) => {
  const variable = Object.keys(ENV_OPTIONS).find((name) => ENV_OPTIONS[name] === key)
  const folders = baseDir === top ? `the folder "${baseDir}"` : `"${baseDir}" or a parent folder up to "${top}"`
  const places = [`${CONFIG_FILES.join(', ')} in ${folders}`, 'the options passed in code']
  if (variable) places.push(`the environment variable ${variable}`)
  return places.join('; ')
}

// An undefined value must not hide the value of a lower layer.
const defined = (object) => Object.fromEntries(Object.entries(object ?? {}).filter(([, value]) => value !== undefined))

const ancestorsOf = (dir) => {
  const folders = [dir]
  while (path.dirname(folders.at(-1)) !== folders.at(-1)) folders.push(path.dirname(folders.at(-1)))
  return folders
}

// The last folder to search: the repository root, which holds .git. Outside a repository, the nearest folder
// with package.json, else baseDir. A config file of a folder above the project must never run.
const searchTop = (baseDir) => {
  const folders = ancestorsOf(baseDir)
  const holds = (name) => (dir) => fs.existsSync(path.join(dir, name))
  return folders.find(holds('.git')) ?? folders.find(holds('package.json')) ?? baseDir
}

// A Playwright config often sits in a subfolder, so the search goes up to searchTop().
const findConfigFile = (baseDir, top) => {
  for (let dir = baseDir; ; dir = path.dirname(dir)) {
    const name = CONFIG_FILES.find((file) => fs.existsSync(path.join(dir, file)))
    if (name) return path.join(dir, name)
    if (dir === top) return undefined
  }
}

// A relative path in a file of a parent folder starts from that folder, not from baseDir.
const PATH_OPTIONS = ['localDir', 'pathToCredentials']
const anchorPaths = (options, fileDir, baseDir) => {
  if (fileDir === baseDir) return options
  const anchored = { ...options }
  for (const key of PATH_OPTIONS) {
    if (typeof anchored[key] === 'string' && !path.isAbsolute(anchored[key])) anchored[key] = path.resolve(fileDir, anchored[key])
  }
  return anchored
}

const readConfigFile = async (filePath) => {
  const isJson = filePath.endsWith('.json')
  let exported
  try {
    if (isJson) {
      exported = JSON.parse(stripBom(fs.readFileSync(filePath, 'utf8')))
    } else {
      exported = await loadModule(filePath)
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

// A variable holds text only. For a name or a path, "false" turns the setting off, as false does in code, and "true"
// gets the error of true. A relative AWS_SECRETS_LOCAL_DIR starts from the current folder, where the command runs:
// a process with another baseDir, such as a Playwright worker, then finds the same copy.
const fromEnvText = (key, text) => {
  if (!TEXT_OPTIONS.includes(key)) return text
  if (text === 'false' || text === 'true') return text === 'true'
  return key === 'localDir' ? path.resolve(text) : text
}
const readEnvOptions = (env) => {
  const options = {}
  for (const [variable, key] of Object.entries(ENV_OPTIONS)) {
    if (env[variable]) options[key] = fromEnvText(key, env[variable])
  }
  if (env.ENV_LOG_MODE === 'silent') options.silent = true
  return options
}

// The type check comes first: a number is set, not missing. It also checks override and allowUnsafeKeys, which
// the wrappers read from the same file, so a wrong value fails before the secret loads.
const validate = (options, search) => {
  const typeError = wrongType(options)
  if (typeError) throw new Error(`${typeError}. Set it in one of: ${placesFor(typeError.match(/^"(\w+)"/)[1], search)}.`)
  for (const key of ['secretName', 'region']) {
    if (typeof options[key] !== 'string' || !options[key].trim()) {
      throw new Error(`"${key}" is missing. Set it in one of: ${placesFor(key, search)}.`)
    }
  }
  const badRegion = regionError(options.region)
  if (badRegion) throw new Error(`${badRegion}. Set it in one of: ${placesFor('region', search)}.`)
  // null counts as not set, as in the type check: the core then uses multi.
  if (options.strategy != null && !STRATEGIES.includes(options.strategy)) {
    throw new Error(`"strategy" must be one of ${STRATEGIES.join(', ')}, not ${shownStrategy(options.strategy)}. Set it in one of: ${placesFor('strategy', search)}.`)
  }
}

// Order, lowest first: the file, the options passed in code, the environment. false turns a setting off after the
// merge, so a false in code also turns off the value of the file.
async function resolveOptions(options = {}, { env = process.env } = {}) {
  const base = options?.baseDir === false ? undefined : options?.baseDir
  if (base != null && typeof base !== 'string') throw new Error('"baseDir" must be a text: the path of a folder.')
  const baseDir = path.resolve(base ?? process.cwd())
  const top = searchTop(baseDir)
  const filePath = findConfigFile(baseDir, top)
  const fromFile = filePath ? anchorPaths(await readConfigFile(filePath), path.dirname(filePath), baseDir) : {}
  const merged = { ...defined(fromFile), ...defined(options), ...readEnvOptions(env), baseDir }
  validate(merged, { baseDir, top })
  return withoutOff(merged)
}

module.exports = { resolveOptions, CONFIG_FILES, ENV_OPTIONS }
