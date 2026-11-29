import type { UpdateSecretCommandOutput } from '@aws-sdk/client-secrets-manager'

export type AwsSsoStrategy = 'profile' | 'default' | 'unset' | 'credentials' | 'multi'

export interface AwsSecretsManagerConfig {
  secretName: string
  region: string
  profile?: string
  kmsKeyId?: string
  /** Relative to the directory passed to the plugin, or absolute. */
  pathToCredentials?: string
  [key: string]: unknown
}

export interface SecretsEnv {
  /** Defaults to 'multi'. */
  AWS_SSO_STRATEGY?: AwsSsoStrategy
  /** Relative to the directory passed to the plugin, or absolute. */
  AWS_SECRETS_LOCAL_DIR?: string
  ENV_LOG_MODE?: string
  AWS_SECRET_MANAGER_CONFIG?: AwsSecretsManagerConfig
  awsSecretsManagerConfig?: AwsSecretsManagerConfig
  [key: string]: unknown
}

export type Secrets = Record<string, unknown>

/**
 * Loads the secret, from the local copy when there is one, and returns env merged with its key/value pairs.
 * @param env - The Cypress `config.env` object
 * @param directory - The folder of cypress.config.js (`__dirname`)
 */
export function getSecretFromAWS<T extends SecretsEnv>(env: T, directory: string): Promise<T & Secrets>

/**
 * Merges secretValue into the stored secret, and into the local copy when AWS_SECRETS_LOCAL_DIR is set.
 * @param directory - The base for pathToCredentials and AWS_SECRETS_LOCAL_DIR; defaults to the working directory
 */
export function updateSecret(env: SecretsEnv, secretValue: Secrets, directory?: string): Promise<UpdateSecretCommandOutput>
