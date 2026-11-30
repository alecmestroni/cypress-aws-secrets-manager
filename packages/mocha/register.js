// Mocha requires this file before it loads any spec file, so the secret loads here, synchronously.
// A spec file can then read process.env at its top level. A parallel worker reuses the secret it inherited.

// Mocha 11.8 and later load the file again with import() when require() throws. The first error is
// thrown again, so the secret does not load twice and the error prints once.
const FAILED = Symbol.for('mocha-aws-secrets-manager.register-failed')
if (globalThis[FAILED]) throw globalThis[FAILED]
try {
  require('./index').loadSecretsSync()
} catch (err) {
  globalThis[FAILED] = err
  throw err
}
