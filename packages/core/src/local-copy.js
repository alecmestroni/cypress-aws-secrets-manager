const fs = require('fs')
const path = require('path')
const { isPlainObject } = require('./validate')

const ARN_REGEX = /^arn:aws[\w-]*:secretsmanager:[^:]+:[^:]+:secret:(.+)$/

// A full ARN keeps its random suffix in the file name, so two secrets never share one file.
const createFilePath = (directory, secretName) => {
  const arn = secretName.match(ARN_REGEX)
  const filePath = path.join(directory, (arn ? arn[1] : secretName) + '.json')
  const relative = path.relative(directory, filePath)
  if (relative.startsWith('..' + path.sep) || path.isAbsolute(relative)) {
    throw new Error(`The secret name "${secretName}" resolves outside the local secrets directory`)
  }
  return filePath
}

// The local copy holds the secrets in clear text: only the owner may read it.
const writeSecretsToFile = (jsonFilePath, secrets) => {
  const directory = path.dirname(jsonFilePath)
  if (!fs.existsSync(directory)) {
    fs.mkdirSync(directory, { recursive: true, mode: 0o700 })
  }
  fs.writeFileSync(jsonFilePath, JSON.stringify(secrets, null, 1), { mode: 0o600 })
  fs.chmodSync(jsonFilePath, 0o600)
}

// A JSON.parse error quotes its input, so the messages never pass it on.
const getLocalSecrets = (jsonFilePath) => {
  let jsonData
  try {
    jsonData = fs.readFileSync(jsonFilePath, 'utf8')
  } catch (err) {
    throw new Error(`Cannot read the local copy "${jsonFilePath}": ${err.message}`)
  }
  let secrets
  try {
    secrets = JSON.parse(jsonData)
  } catch {
    throw new Error(`The local copy "${jsonFilePath}" is not valid JSON`)
  }
  if (!isPlainObject(secrets)) {
    throw new Error(`The local copy "${jsonFilePath}" must hold a JSON object of key/value pairs`)
  }
  return secrets
}

module.exports = { createFilePath, writeSecretsToFile, getLocalSecrets }
