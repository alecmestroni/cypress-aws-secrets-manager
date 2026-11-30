// A test compiles this file, also with exactOptionalPropertyTypes. false turns an option off, and a logger can have
// log in place of info, as at run time.
import { loadSecrets, loadSync, publishToEnv, resolveOptions, updateSecret, type CoreOptions } from '../..'

declare const ci: boolean
const logOnly = { log: (...args: unknown[]) => {}, warn: (...args: unknown[]) => {}, error: (...args: unknown[]) => {} }

export const options: CoreOptions = {
  secretName: 'my-team/e2e',
  region: 'eu-west-1',
  logger: logOnly,
  localDir: !ci && '.secrets',
  profile: false,
  kmsKeyId: false,
  pathToCredentials: false,
  baseDir: false
}

export async function calls(): Promise<void> {
  await loadSecrets(options)
  await updateSecret({ ...options, kmsKeyId: false }, { a: 1 })
  await resolveOptions({ baseDir: false, localDir: ci && '.secrets' })
  loadSync({ localDir: false })
  publishToEnv({ a: '1' }, { onSkip: null })
}

// @ts-expect-error A logger needs warn.
export const noWarn: CoreOptions = { secretName: 's', region: 'r', logger: { log() {}, error() {} } }
// @ts-expect-error true is no folder.
export const trueDir: CoreOptions = { secretName: 's', region: 'r', localDir: true }
