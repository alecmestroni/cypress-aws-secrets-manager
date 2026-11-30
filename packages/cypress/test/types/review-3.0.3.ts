// A test compiles this file, also with exactOptionalPropertyTypes. false counts as not set, as at run time.
import { getSecretFromAWS, updateSecret, type SecretsEnv } from '../..'

declare const ci: boolean
const env: SecretsEnv = {
  AWS_SECRETS_LOCAL_DIR: false,
  AWS_SECRET_MANAGER_CONFIG: { secretName: 'my-team/e2e', region: 'eu-west-1', kmsKeyId: false, profile: false, pathToCredentials: false }
}
const later: SecretsEnv = { AWS_SECRETS_LOCAL_DIR: ci && '.secrets', AWS_SECRET_MANAGER_CONFIG: { secretName: 'my-team/e2e', region: 'eu-west-1' } }

export async function calls(): Promise<void> {
  await getSecretFromAWS(env, '/project/e2e')
  await updateSecret(later, { a: 1 })
}
