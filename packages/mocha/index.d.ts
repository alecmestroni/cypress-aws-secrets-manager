import type { Logger, UpdateSecretCommandOutput } from 'aws-secrets-manager-core'

export type { Logger }

export type Strategy = 'profile' | 'default' | 'unset' | 'credentials' | 'multi'

export interface SecretsOptions {
  /** Secret name or ARN. Env: AWS_SECRETS_NAME. */
  secretName?: string | undefined
  /** AWS region name, such as eu-west-1. Env: AWS_SECRETS_REGION. */
  region?: string | undefined
  /** Login strategy. Default 'multi'. Env: AWS_SSO_STRATEGY. */
  strategy?: Strategy | undefined
  /** AWS SSO profile name. Env: AWS_SECRETS_PROFILE. */
  profile?: string | false | undefined
  /** Credentials JSON file, relative to baseDir or absolute. */
  pathToCredentials?: string | false | undefined
  kmsKeyId?: string | false | undefined
  /** Local copy folder, relative to baseDir or absolute. Env: AWS_SECRETS_LOCAL_DIR. */
  localDir?: string | false | undefined
  /** Where the search for aws-secrets.config.* starts. Default process.cwd(). */
  baseDir?: string | false | undefined
  /** Hides the progress lines. The status lines, warnings and errors still print. Env: ENV_LOG_MODE=silent. */
  silent?: boolean | undefined
  /** A logger with warn, error, and info or log, such as console. */
  logger?: Logger | undefined
  /** Replace variables that already exist in process.env. Default false. */
  override?: boolean | undefined
  /** Unsafe key names to put in process.env all the same, such as ['NODE_OPTIONS']. Without it, a key that makes
   * programs run code (NODE_OPTIONS, BASH_ENV, PATH, LD_PRELOAD...) stays out of process.env, and in getSecrets(). */
  allowUnsafeKeys?: readonly string[] | undefined
}

export type Secrets = Record<string, unknown>

/** Loads the secret, then fills process.env and AWS_SECRETS_JSON. */
export function loadSecrets(options?: SecretsOptions): Promise<Secrets>

/**
 * Loads the secret in a child process and waits for it, then fills process.env and AWS_SECRETS_JSON.
 * Reuses the secret that this process or a parent process loaded: the same name in the same region, or the same ARN.
 * The options cannot hold a logger.
 */
export function loadSecretsSync(options?: Omit<SecretsOptions, 'logger'>): Secrets

/** Returns the secrets from memory, or from AWS_SECRETS_JSON. Throws when the setup did not run. */
export function getSecrets(): Secrets

/**
 * Merges values into the stored secret and its local copy. When the options name the loaded secret, or when nothing
 * is loaded, it then refreshes the env and the memory of this process. Another secret leaves them as they are.
 * values is a plain object, also one that an interface types.
 */
export function updateSecret(values: object, options?: SecretsOptions): Promise<UpdateSecretCommandOutput>
