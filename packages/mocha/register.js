// Mocha requires this file before it loads any spec file, so the secret loads here, synchronously.
// A spec file can then read process.env at its top level. A parallel worker reuses the secret it inherited.
require('./index').loadSecretsSync()
