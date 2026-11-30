// Loads a .js, .cjs or .mjs file: a config file or a credentials file.
const fs = require('fs')
const { pathToFileURL } = require('url')
const { isPlainObject } = require('./validate')

// require() cannot load an ES module before Node 22.12, nor one with top-level await after it.
const IMPORT_INSTEAD = new Set(['ERR_REQUIRE_ESM', 'ERR_REQUIRE_ASYNC_MODULE'])

// An ES module namespace has a `default` key. A CommonJS value that looks the same is unwrapped too.
// A namespace with named exports only becomes a plain object, as it was read before.
const unwrapDefault = (value) => {
  const namespace = value?.[Symbol.toStringTag] === 'Module'
  if ((namespace || isPlainObject(value)) && 'default' in value) return value.default
  return namespace ? { ...value } : value
}

// Node keeps an ES module for the life of the process, by its URL: a fresh read needs a new URL.
let generation = 0

// Returns what the file exports: the default export of an ES module. `fresh` reads a changed file
// again: require() keeps a file under its real path, also when the path goes through a symlink.
async function loadModule(filePath, { fresh = false } = {}) {
  const url = () => pathToFileURL(filePath).href + (fresh ? `?fresh=${++generation}` : '')
  let exported
  try {
    if (fresh) {
      delete require.cache[filePath]
      delete require.cache[fs.realpathSync(filePath)]
    }
    exported = require(filePath)
    // require() of an ES module gives its namespace from the ES module cache, which delete cannot reach.
    if (fresh && exported?.[Symbol.toStringTag] === 'Module') exported = await import(url())
  } catch (err) {
    if (!IMPORT_INSTEAD.has(err?.code)) throw err
    exported = await import(url())
  }
  return unwrapDefault(exported)
}

module.exports = { loadModule }
