// A test compiles this file, also with exactOptionalPropertyTypes. false turns an option off, and a logger can have
// log in place of info, or both, as at run time.
import { loadSecrets, loadSecretsSync, updateSecret } from '../..'

declare const ci: boolean
const logOnly = { log: (...args: unknown[]) => {}, warn: (...args: unknown[]) => {}, error: (...args: unknown[]) => {} }

export async function calls(): Promise<void> {
  await loadSecrets({ secretName: 'my-team/e2e', localDir: ci && '.secrets-dev', logger: logOnly })
  await loadSecrets({ logger: { info() {}, log() {}, warn() {}, error() {} } })
  await updateSecret({ a: 1 }, { kmsKeyId: false, profile: false, pathToCredentials: false, baseDir: false })
  loadSecretsSync({ localDir: false })
}
