import type { UpdateSecretCommandOutput } from 'aws-secrets-manager-core'

export type AwsSsoStrategy = 'profile' | 'default' | 'unset' | 'credentials' | 'multi'

// false counts as not set, as in 2.x.
export interface AwsSecretsManagerConfig {
  secretName: string
  /** AWS region name, such as eu-west-1. An ARN uses the region in the ARN. */
  region: string
  profile?: string | false | undefined
  kmsKeyId?: string | false | undefined
  /** Relative to the directory passed to the plugin, or absolute. */
  pathToCredentials?: string | false | undefined
  [key: string]: unknown
}

export interface SecretsEnv {
  /** Defaults to 'multi'. false: not set. */
  AWS_SSO_STRATEGY?: AwsSsoStrategy | false | undefined
  /** Relative to the directory passed to the plugin, or absolute. false turns the local copy off. */
  AWS_SECRETS_LOCAL_DIR?: string | false | undefined
  ENV_LOG_MODE?: string | undefined
  AWS_SECRET_MANAGER_CONFIG?: AwsSecretsManagerConfig | undefined
  awsSecretsManagerConfig?: AwsSecretsManagerConfig | undefined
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
 * @param secretValue - A plain object, also one that an interface types
 * @param directory - The base for pathToCredentials and AWS_SECRETS_LOCAL_DIR; defaults to the working directory
 */
export function updateSecret(env: SecretsEnv, secretValue: object, directory?: string): Promise<UpdateSecretCommandOutput>
