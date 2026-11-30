const { SecretsManagerClient, GetSecretValueCommand, UpdateSecretCommand } = require('@aws-sdk/client-secrets-manager')
const { fromSSO } = require('@aws-sdk/credential-providers')
const converter = require('number-to-words')
// The colors follow stderr, where the core logger writes.
const chalk = require('chalk').stderr
const path = require('path')
const fs = require('fs')
const { pathToFileURL } = require('url')
const { createLogger, separator } = require('./logger')
const { createFilePath, getLocalSecrets, writeSecretsToFile } = require('./local-copy')
const { REPORTED, isPlainObject, throwException, validateOptions, reasonOf, stripBom } = require('./validate')
const { loadModule } = require('./load-module')
const { withSecretLock, secretIdOf } = require('./lock')
const { parseArn, rememberArn, resolvedArnOf, nameOfFullArn } = require('./secret-key')
const { publishedReference } = require('./env')

// The order 'multi' tries; 'multi' itself is not a client strategy.
const MULTI_STRATEGIES = ['profile', 'default', 'unset', 'credentials']
// A long-term IAM user key has no session token.
const MANDATORY_CREDENTIALS = ['accessKeyId', 'secretAccessKey']

const mask = (object) => Object.fromEntries(Object.keys(object).map((key) => [key, '*'.repeat(5)]))

// Keeps the stored text of each number for the text written back: a JavaScript number turns 1.0 into 1
// and drops the last digits of a large integer, so a key that nobody changed would change.
const parseExact = (text) =>
  typeof JSON.rawJSON === 'function'
    ? JSON.parse(text, (key, value, context) => (typeof value === 'number' && context?.source !== undefined ? JSON.rawJSON(context.source) : value))
    : JSON.parse(text)

// An undefined value changes nothing: JSON.stringify would drop the key, and delete it from the secret.
const definedValues = (values) => Object.fromEntries(Object.entries(values).filter(([, value]) => value !== undefined))

// JSON.stringify drops a function or a Symbol, writes null for NaN, Infinity and an invalid Date, throws on a BigInt,
// and writes {} for an object that keeps its data out of its own keys. So the stored key would go, or change, without
// a word. The check runs before the update reads. The tag, not instanceof, also finds an object of another realm.
const EMPTY_IN_JSON = new Set(['Map', 'Set', 'WeakMap', 'WeakSet', 'RegExp', 'Error', 'Promise'])
// JSON writes the value inside these objects.
const BOXED = new Set(['String', 'Number', 'Boolean'])
const article = (word) => `${/^[AEIOUaeiou]/.test(word) ? 'an' : 'a'} ${word}`
// Undefined for an object that only carries the tag of a Date or a Number.
const unbox = (method, value) => {
  try {
    return method.call(value)
  } catch {
    return undefined
  }
}
const tagOf = (value) => (typeof value === 'object' && value !== null ? Object.prototype.toString.call(value).slice(8, -1) : undefined)
// An object of a class, or of a built-in type, whose own keys are empty. A plain object or a list can be empty.
// The class name follows "an object of class", so no article depends on how the name sounds.
const emptyInstance = (value, tag) => {
  const proto = Object.getPrototypeOf(value)
  if (proto === null || Object.getPrototypeOf(proto) === null || Array.isArray(value) || BOXED.has(tag)) return false
  return typeof value.toJSON !== 'function' && Object.keys(value).length === 0
}
const lostInJson = (value) => {
  const type = typeof value
  if (type === 'number') return Number.isFinite(value) ? undefined : String(value)
  if (type === 'function' || type === 'symbol') return `a ${type}`
  if (type === 'bigint') return 'a BigInt'
  const tag = tagOf(value)
  if (tag === undefined) return undefined
  if (EMPTY_IN_JSON.has(tag)) return article(tag)
  const number = tag === 'Number' ? unbox(Number.prototype.valueOf, value) : undefined
  if (typeof number === 'number' && !Number.isFinite(number)) return `${number} in a Number object`
  if (!emptyInstance(value, tag)) return undefined
  const name = typeof value.constructor === 'function' && value.constructor.name ? value.constructor.name : undefined
  return name ? `an object of class ${name}` : 'an object of a class with no own keys'
}
// The path of a nested value, such as "target[0]" or "db.port". A top key keeps its text as it is.
const pathOf = (parent, key, holder) => {
  if (parent === undefined) return key
  if (Array.isArray(holder)) return `${parent}[${key}]`
  return /^[A-Za-z_$][\w$]*$/.test(key) ? `${parent}.${key}` : `${parent}[${JSON.stringify(key)}]`
}
function checkJsonValues(values) {
  const paths = new WeakMap()
  // A function, not an arrow: `this` is the object that holds the key, as JSON.stringify gives it.
  JSON.stringify(values, function (key, value) {
    if (key === '' && this[''] === values) return value
    const where = pathOf(paths.get(this), key, this)
    // The holder keeps the value before its toJSON(): an invalid Date gives null, and a toJSON() can give nothing.
    const original = this[key]
    let what = lostInJson(value)
    if (value === undefined && original !== undefined) what = 'an object whose toJSON() returns nothing'
    else if (value === null && tagOf(original) === 'Date' && Number.isNaN(unbox(Date.prototype.getTime, original))) what = 'an invalid Date'
    if (what) throw new Error(`The value of "${where}" is ${what}, which JSON cannot hold. Pass a text, a number, true, false, null, a list or an object.`)
    if (typeof value === 'object' && value !== null) paths.set(value, where)
    return value
  })
}

const settings = {
  // How long an update waits until a read returns the version that it wrote, or a version newer than the last one.
  consistencyMs: 10_000
}
const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms))

const versionOf = (response) => ({ versionId: response?.VersionId, createdDate: response?.CreatedDate?.getTime?.(), arn: response?.ARN })

// Secrets Manager can answer a read with the version before the last write, for some seconds. A version that is
// older than the last write of this machine comes from such a server. The id of the version that the last write
// replaced tells it also when two dates are equal. A secret of another account has the same lock, not the same ARN.
const isOlder = (version, last) => {
  if (!last?.versionId || !version?.versionId || version.versionId === last.versionId) return false
  if (last.secret && version.arn && last.secret !== secretIdOf(version.arn)) return false
  if (version.versionId === last.previousId) return true
  if (version.createdDate === undefined) return false
  return last.createdDate === undefined || version.createdDate < last.createdDate
}

// These errors come after a login that worked: the secret, the region or the permissions are wrong.
const AFTER_LOGIN = new Set(['ResourceNotFoundException', 'AccessDeniedException', 'DecryptionFailure', 'InvalidRequestException', 'InvalidParameterException'])
// The credentials resolve when the request is signed, and the SDK wraps each login error in CredentialsProviderError.
// So a raw network error comes from the Secrets Manager endpoint: a region with no endpoint, or no network.
const NETWORK_CODES = new Set(['ENOTFOUND', 'EAI_AGAIN', 'ECONNREFUSED', 'ECONNRESET', 'ETIMEDOUT', 'EHOSTUNREACH', 'ENETUNREACH'])
const unreachable = (err) =>
  NETWORK_CODES.has(err?.code) && err.name !== 'CredentialsProviderError' && (typeof err.hostname !== 'string' || err.hostname.includes('secretsmanager'))

// The AWS SDK ends each error that needs a new SSO login with this advice.
const SSO_LOGIN_ADVICE = 'aws sso login'
const ssoSessionEnded = (err) => typeof err?.message === 'string' && err.message.includes(SSO_LOGIN_ADVICE)

// The profile that an attempt logs in with. 'unset' uses the SDK chain, which reads AWS_PROFILE.
const profileOf = (options, strategy) => ({ profile: options.profile, default: 'default', unset: process.env.AWS_PROFILE })[strategy]

const sessionOf = (profile) => (profile ? `The AWS SSO session of profile "${profile}"` : 'The AWS SSO session')
const loginCommand = (profile) => {
  const name = profile && (/^[\w.@+-]+$/.test(profile) ? profile : JSON.stringify(profile))
  return name ? `${SSO_LOGIN_ADVICE} --profile ${name}` : SSO_LOGIN_ADVICE
}

// A session that ended is no configuration error. The first line says so, and gives the command to copy.
function throwSessionEnded(log, profile, details) {
  throwException(log, `${sessionOf(profile)} has ended. Log in again with this command, then start the run again:\n  ${loginCommand(profile)}\n\n${details}`, 'The AWS SSO session has ended')
}

// Relative paths resolve from baseDir, the folder of the runner configuration.
const resolveFrom = (options, target) => path.resolve(options.baseDir ?? process.cwd(), target)

// The secret of an ARN is in the region of the ARN. A name is in the region of the options.
const regionOf = (options) => parseArn(options.secretName)?.region ?? options.region

const copyPath = (options, secretName) => resolveFrom(options, createFilePath(options.localDir, secretName))
// Undefined for a name that would place the file outside localDir.
const copyPathOrNone = (options, secretName) => {
  try {
    return copyPath(options, secretName)
  } catch {
    return undefined
  }
}

async function loadSecrets(input) {
  const options = validateOptions(input)
  const log = createLogger(options)
  const { secretName, localDir } = options

  if (localDir) {
    const relativePath = createFilePath(localDir, secretName)
    const jsonFilePath = resolveFrom(options, relativePath)
    log.info(`Extracting local configurations from: "${jsonFilePath}"\n`)
    if (fs.existsSync(jsonFilePath)) {
      const secrets = getLocalSecrets(jsonFilePath)
      logSecrets(log, secrets, relativePath)
      return secrets
    }
    log.info('Local copy not found: fetching the secret from AWS Secrets Manager.')
    log.info(separator)
  }

  const { secrets, secretString, version } = await resolveSecret(options, log)
  rememberArn(options, version.arn)
  logSecrets(log, secrets, secretName)

  if (localDir) {
    const jsonFilePath = resolveFrom(options, createFilePath(localDir, secretName))
    writeSecretsToFile(jsonFilePath, parseExact(secretString))
    log.info(`\n√ Secrets saved locally in: "${jsonFilePath}"`)
  }
  return secrets
}

async function updateSecret(input, values) {
  const options = validateOptions(input)
  if (!isPlainObject(values)) {
    throw new Error('The values to merge must be an object of key/value pairs')
  }
  const changes = definedValues(values)
  checkJsonValues(changes)
  const log = createLogger(options)
  const { secretName, kmsKeyId, localDir } = options
  // A name that places the copy outside localDir stops the update before AWS changes.
  if (localDir) copyPath(options, secretName)
  log.info('Updating secret value for secretName: ' + chalk.cyan(secretName) + (kmsKeyId ? ' with kmsKeyId: ' + chalk.cyan(kmsKeyId) : ''))

  try {
    return await withSecretLock(options, async (versions) => {
      const read = await resolveSecret(options, log)
      const { client } = read
      const last = versions.last(read.version.arn)
      const merged = isOlder(read.version, last) ? await readNotOlder(client, secretName, last) : read
      const updatedSecrets = { ...parseExact(merged.secretString), ...changes }
      const response = await client.send(
        new UpdateSecretCommand({
          SecretId: secretName,
          SecretString: JSON.stringify(updatedSecrets),
          ...(kmsKeyId && { KmsKeyId: kmsKeyId })
        })
      )
      const arn = response?.ARN ?? read.version.arn
      rememberArn(options, arn)
      const written = await waitForVersion(client, secretName, response?.VersionId)
      versions.save(written && { ...written, arn: written.arn ?? arn, previousId: merged.version?.versionId })
      const name = parseArn(secretName) ? await nameArnOf(client, arn, (source) => holdsName(options, source)) : {}
      // The local copy wins over AWS on the next run, so a stale one would undo the update.
      if (localDir) refreshCopies(log, copiesOf(options, arn, name, log), updatedSecrets)
      log.log(chalk.green('\n√ ') + 'Secret updated successfully: ' + chalk.cyan(secretName))
      return response
    })
  } catch (err) {
    // A load error printed its block already.
    if (!err?.[REPORTED]) log.error('⚠️  Error updating secret: ' + err.message)
    throw err
  }
}

// The ARN of the name in a full ARN, for the login of the update. A load by name from a local copy learns no ARN, and
// the name can be a secret of another account. So when a copy or process.env holds the name, one read by name asks.
async function nameArnOf(client, arn, needed) {
  const name = nameOfFullArn(arn)
  if (name === undefined) return {}
  const source = { secretName: name, region: parseArn(arn).region }
  if (resolvedArnOf(source) === undefined && needed(source)) {
    try {
      rememberArn(source, (await getSecretValue(client, name))?.ARN)
    } catch (err) {
      return { name, failure: reasonOf(err) }
    }
  }
  return { name, arn: resolvedArnOf(source) }
}

// True when process.env holds this name without its ARN, or a copy of the name exists apart from the copy of the call.
const holdsName = (options, { secretName, region }) => {
  const published = publishedReference()
  if (published?.name === secretName && published.region === region && published.arn === undefined) return true
  const file = options.localDir && copyPathOrNone(options, secretName)
  return Boolean(file) && file !== copyPathOrNone(options, options.secretName) && fs.existsSync(file)
}

// The copy of the call, and each other copy of the same secret: the copy of its full ARN, and the copy of its name
// when AWS gave the same ARN for the name. A copy of a name of another account stays as it is.
function copiesOf(options, arn, name, log) {
  const files = [copyPath(options, options.secretName)]
  const other = (file) => file !== undefined && !files.includes(file) && fs.existsSync(file)
  const arnFile = arn && copyPathOrNone(options, arn)
  if (other(arnFile)) files.push(arnFile)
  const nameFile = name.name !== undefined ? copyPathOrNone(options, name.name) : undefined
  if (other(nameFile)) {
    if (name.arn === arn) files.push(nameFile)
    else if (name.arn === undefined) {
      const reason = name.failure ? `: ${name.failure}` : ''
      log.warn(`⚠️  The local copy "${nameFile}" was not updated: AWS did not tell whether the name "${name.name}" is this secret${reason}. If it is, delete that copy.`)
    }
  }
  return files
}

// A copy that cannot be written is deleted, so the next run reads AWS and not the old values.
function refreshCopies(log, files, values) {
  const stale = []
  for (const file of files) {
    try {
      writeSecretsToFile(file, values)
      log.info(`√ Local copy updated in: "${file}"`)
    } catch (err) {
      // A copy that does not exist holds no old values, as when localDir is a file.
      if (!fs.existsSync(file)) {
        log.warn(`⚠️  The local copy "${file}" could not be written: ${err.message}. So the next run reads AWS.`)
        continue
      }
      try {
        fs.rmSync(file, { force: true })
        log.warn(`⚠️  The local copy "${file}" could not be written: ${err.message}. It was deleted, so the next run reads AWS.`)
      } catch {
        stale.push(`"${file}" (${err.message})`)
      }
    }
  }
  if (stale.length === 0) return
  const message = `The secret is updated in AWS, but the local copy keeps the old values: ${stale.join(', ')}. Delete it, or the next run reads the old values.`
  log.error(`⚠️  ${message}`)
  throw Object.defineProperty(new Error(message), REPORTED, { value: true })
}

function logSecrets(log, secrets, source) {
  log.info(chalk.yellow('secrets: ') + JSON.stringify(mask(secrets), null, 1) + '\n')
  log.log(chalk.green('√ ') + chalk.white('Secret loaded correctly from: ') + chalk.cyan(`< ${source} >`))
}

// Reads the current version again until it is not older than the last write of this machine. The update then
// merges into the newest values, and drops no key that the last update added.
async function readNotOlder(client, secretName, last) {
  const end = Date.now() + settings.consistencyMs
  for (let delay = 50; ; delay = Math.min(delay * 2, 1000)) {
    await sleep(delay)
    const response = await getSecretValue(client, secretName)
    parseSecret(response, secretName)
    const read = { secretString: response.SecretString, version: versionOf(response) }
    if (!isOlder(read.version, last)) return read
    // Without the date of the last write, the read cannot prove it is stale: it goes on, as before.
    if (Date.now() + delay > end) {
      if (last.createdDate === undefined && read.version.versionId !== last.previousId) return read
      throw new Error(
        `Secrets Manager still returns a version of "${secretName}" that is older than the update made on this machine ` +
          `${Math.round((Date.now() - last.savedAt) / 1000)} seconds ago. The update stopped, so it drops no key. Run it again.`
      )
    }
  }
}

// The update keeps its lock until a read returns the version that it wrote, so the next update can tell an older
// read. A newer write of another machine wins, and its date shows that. An error here does not undo the write.
async function waitForVersion(client, secretName, versionId) {
  if (!versionId) return undefined
  const end = Date.now() + settings.consistencyMs
  for (let delay = 50; ; delay = Math.min(delay * 2, 1000)) {
    try {
      const response = await getSecretValue(client, secretName, versionId)
      if (response?.VersionId === versionId) return versionOf(response)
    } catch {}
    if (Date.now() + delay > end) return { versionId }
    await sleep(delay)
  }
}

const getSecretValue = (client, secretName, versionId) =>
  client.send(new GetSecretValueCommand({ SecretId: secretName, ...(versionId ? { VersionId: versionId } : { VersionStage: 'AWSCURRENT' }) }))

// Returns the client that read the secret, so an update reuses the same credentials.
async function resolveSecret(options, log) {
  const strategy = options.strategy ?? 'multi'
  log.info('AWS SSO strategy: ' + JSON.stringify(strategy))
  return strategy === 'multi' ? tryMultiStrategy(options, log) : getSecretsFromAws(options, strategy, log)
}

async function tryMultiStrategy(options, log) {
  const failures = []
  // The first attempt whose SSO session ended. Another strategy can still succeed.
  let ended
  // The first attempt that logged in, but did not get the secret.
  let loggedIn
  for (const [index, strategy] of MULTI_STRATEGIES.entries()) {
    const attempt = index + 1
    let client
    let response
    try {
      client = await createClient(options, strategy, attempt, log)
      response = await fetchSecret(client, options.secretName, log)
    } catch (err) {
      log.info(chalk.red(converter.toOrdinal(attempt) + ' attempt FAILED with ERROR: ') + chalk.white(err.message))
      failures.push(`${strategy}: ${reasonOf(err)}`)
      if (!ended && ssoSessionEnded(err)) ended = { profile: profileOf(options, strategy) }
      if (!loggedIn && (AFTER_LOGIN.has(err?.name) || unreachable(err))) loggedIn = { strategy, reason: reasonOf(err), unreachable: unreachable(err) }
      continue
    }
    // Outside the try: a secret that does not parse is not a login failure to retry.
    return readResult(client, response, options, log)
  }
  // A login that worked tells more than a session that ended, which the run may not need. Its command stays.
  if (loggedIn) {
    const problem = loggedIn.unreachable
      ? `Secrets Manager could not be reached in region ${regionOf(options)}: ${loggedIn.reason}\nCheck the region and the network.`
      : `Secrets Manager did not give the secret "${options.secretName}" in region ${regionOf(options)}: ${loggedIn.reason}\nCheck the secret name, the region and the permissions.`
    const login = ended ? `\n${sessionOf(ended.profile)} has also ended. If the secret is in the account of that profile, log in again with:\n  ${loginCommand(ended.profile)}` : ''
    throwException(log, `The login of the "${loggedIn.strategy}" strategy worked, but ${problem}${login}\nEvery attempt:\n${failures.join('\n')}`)
  }
  const reasons = 'All login attempts have been exhausted. Unable to log in using any supported credential strategy.\n' + failures.join('\n')
  if (ended) throwSessionEnded(log, ended.profile, reasons)
  throwException(log, reasons)
}

async function getSecretsFromAws(options, strategy, log) {
  let client
  let response
  try {
    client = await createClient(options, strategy, 1, log)
    response = await fetchSecret(client, options.secretName, log)
  } catch (err) {
    if (ssoSessionEnded(err)) throwSessionEnded(log, profileOf(options, strategy), reasonOf(err))
    throwException(log, err)
  }
  return readResult(client, response, options, log)
}

// A secret that is not a JSON object prints the error block, as a failed login does.
function readResult(client, response, options, log) {
  let secrets
  try {
    secrets = parseSecret(response, options.secretName)
  } catch (err) {
    throwException(log, err)
  }
  return { client, secrets, secretString: response.SecretString, version: versionOf(response) }
}

async function fetchSecret(client, secretName, log) {
  const response = await getSecretValue(client, secretName)
  log.info(chalk.green('\n√ ') + 'AWS SDK credentials are set up correctly!\n')
  log.info('Extracting secret from: ' + chalk.cyan('"AWS Secrets Manager"\n'))
  return response
}

// The messages never quote SecretString: a plaintext secret is the secret itself.
function parseSecret(response, secretName) {
  if (typeof response?.SecretString !== 'string') {
    throw new Error(`Secret "${secretName}" has no SecretString: binary secrets are not supported`)
  }
  let secrets
  let parsed = true
  try {
    secrets = JSON.parse(response.SecretString)
  } catch {
    parsed = false
  }
  if (!isPlainObject(secrets)) {
    const json = `it holds a JSON ${Array.isArray(secrets) ? 'array' : secrets === null ? 'null' : typeof secrets}`
    const kind = response.SecretString.trim() === '' ? 'it is empty' : parsed ? json : 'plaintext secrets are not supported'
    throw new Error(`Secret "${secretName}" is not a JSON object of key/value pairs: ${kind}`)
  }
  return secrets
}

function createClient(options, strategy, counter, log) {
  switch (strategy) {
    case 'profile':
      return setClientWithSSO(options, counter, log)
    case 'default':
      // A copy: the caller's options keep their own profile for the next calls.
      return setClientWithSSO({ ...options, profile: 'default' }, counter, log)
    case 'unset':
      return setClientWithoutCredentials(options, counter, log)
    case 'credentials':
      return setClientWithCredentials(options, counter, log)
    default:
      throw new Error('Strategy type: ' + chalk.cyan(strategy) + ' not supported')
  }
}

function setClientWithSSO(options, counter, log) {
  const profile = options.profile ? chalk.cyan(JSON.stringify(options.profile)) : 'none set'
  log.info('\n' + converter.toOrdinal(counter) + ' attempt: Trying to retrieve secrets using profile: ' + profile)
  if (!options.profile) {
    throw new Error("The 'profile' strategy needs the 'profile' option")
  }
  return new SecretsManagerClient({
    region: regionOf(options),
    credentials: fromSSO({ profile: options.profile })
  })
}

function setClientWithoutCredentials(options, counter, log) {
  log.info('\n' + converter.toOrdinal(counter) + ' attempt: Trying to retrieve secrets using AWS credentials from environment variables')
  return new SecretsManagerClient({ region: regionOf(options) })
}

async function setClientWithCredentials(options, counter, log) {
  log.info('\n' + converter.toOrdinal(counter) + ' attempt: Trying to retrieve secrets using AWS credentials passed by user')
  if (!options.pathToCredentials) {
    throw new Error("The 'credentials' strategy needs the 'pathToCredentials' option")
  }
  // resolve(), not join(): an absolute path keeps the credentials outside the project.
  const file = resolveFrom(options, options.pathToCredentials)
  const credentials = await readCredentialsFile(file)
  // A plain error: 'multi' lists it with the other attempts, so a block of its own would print twice.
  const missing = MANDATORY_CREDENTIALS.filter((key) => !credentials?.[key])
  if (missing.length > 0) throw new Error(`The credentials file "${file}" lacks: ${missing.join(', ')}. It needs ${MANDATORY_CREDENTIALS.join(' and ')}.`)
  log.info('\n' + chalk.cyan('\nCredentials imported correctly: ') + chalk.white(JSON.stringify(mask(credentials), null, 1)))
  const { accessKeyId, secretAccessKey, sessionToken } = credentials
  return new SecretsManagerClient({
    region: regionOf(options),
    credentials: { accessKeyId, secretAccessKey, ...(sessionToken && { sessionToken }) }
  })
}

const escapeRegExp = (text) => text.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')

// The line of the error in the file, from the stack. Empty when the stack does not name the file.
const lineOf = (err, file) => {
  const stack = typeof err?.stack === 'string' ? err.stack : ''
  let real = file
  try {
    real = fs.realpathSync(file)
  } catch {}
  // require() names the real path of the file, import() its URL, with the query of a fresh read.
  for (const name of new Set([file, real, pathToFileURL(file).href, pathToFileURL(real).href])) {
    const line = new RegExp(`${escapeRegExp(name)}(?:\\?[^:\\s]*)?:(\\d+)`).exec(stack)
    if (line) return ` at line ${line[1]}`
  }
  return ''
}

const isFile = (candidate) => fs.statSync(candidate, { throwIfNoEntry: false })?.isFile() === true

// An existing file wins, so a file without extension that holds JSON is parsed. Else a path without
// extension finds what require() finds, as in 2.x: a .js or .json file, or the index of a folder.
const findCredentialsFile = (filePath) => {
  if (isFile(filePath)) return filePath
  if (path.extname(filePath)) return undefined
  try {
    return require.resolve(filePath)
  } catch {
    return undefined
  }
}

// A JSON file is parsed, not required: require() caches it, so refreshed credentials went unseen.
async function readCredentialsFile(filePath) {
  const found = findCredentialsFile(filePath)
  if (!found) {
    throw new Error(`Cannot find the credentials file "${filePath}"`)
  }
  if (['.js', '.cjs', '.mjs'].includes(path.extname(found))) {
    // A fresh read, so changed credentials are seen. An ES module gives its default export.
    let credentials
    try {
      credentials = await loadModule(found, { fresh: true })
    } catch (err) {
      // The text of a syntax or reference error can quote the file, so a key. Only the kind and the line go out.
      // Node gives no line for a syntax error in an ES module: node --check shows it to the user only.
      const line = lineOf(err, found)
      const hint = !line && err?.name === 'SyntaxError' ? `: node --check "${found}" shows the line` : ''
      throw new Error(`Cannot load the credentials file "${found}": ${err?.name ?? 'Error'}${line}. Check its JavaScript${hint}.`)
    }
    if (!isPlainObject(credentials)) throw new Error(`The credentials file "${found}" must export an object`)
    return credentials
  }
  let credentials
  try {
    credentials = JSON.parse(stripBom(fs.readFileSync(found, 'utf8')))
  } catch {
    throw new Error(`The credentials file "${found}" is not valid JSON`)
  }
  if (!isPlainObject(credentials)) {
    throw new Error(`The credentials file "${found}" must hold a JSON object`)
  }
  return credentials
}

module.exports = { loadSecrets, updateSecret, settings }
