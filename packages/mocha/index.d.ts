import type { UpdateSecretCommandOutput } from 'aws-secrets-manager-core'

export type Strategy = 'profile' | 'default' | 'unset' | 'credentials' | 'multi'

export interface Logger {
  info(...args: unknown[]): void
  warn(...args: unknown[]): void
  error(...args: unknown[]): void
}

export interface SecretsOptions {
  /** Secret name or full ARN. Env: AWS_SECRETS_NAME. */
  secretName?: string
  /** AWS region. Env: AWS_SECRETS_REGION. */
  region?: string
  /** Login strategy. Default 'multi'. Env: AWS_SSO_STRATEGY. */
  strategy?: Strategy
  /** AWS SSO profile name. Env: AWS_SECRETS_PROFILE. */
  profile?: string
  /** Credentials JSON file, relative to baseDir or absolute. */
  pathToCredentials?: string
  kmsKeyId?: string
  /** Local copy folder, relative to baseDir or absolute. Env: AWS_SECRETS_LOCAL_DIR. */
  localDir?: string
  /** Where the search for aws-secrets.config.* starts. Default process.cwd(). */
  baseDir?: string
  /** Hides the progress lines. The status lines, warnings and errors still print. Env: ENV_LOG_MODE=silent. */
  silent?: boolean
  logger?: Logger
  /** Replace variables that already exist in process.env. Default false. */
  override?: boolean
  /** Unsafe key names to put in process.env all the same, such as ['NODE_OPTIONS']. Without it, a key that makes
   * programs run code (NODE_OPTIONS, BASH_ENV, PATH, LD_PRELOAD...) stays out of process.env, and in getSecrets(). */
  allowUnsafeKeys?: string[]
}

export type Secrets = Record<string, unknown>

/** Loads the secret, then fills process.env and AWS_SECRETS_JSON. */
export function loadSecrets(options?: SecretsOptions): Promise<Secrets>

/**
 * Loads the secret in a child process and waits for it, then fills process.env and AWS_SECRETS_JSON.
 * Reuses the secret that this process or a parent process loaded for the same name and region.
 * The options cannot hold a logger.
 */
export function loadSecretsSync(options?: Omit<SecretsOptions, 'logger'>): Secrets

/** Returns the secrets from memory, or from AWS_SECRETS_JSON. Throws when the setup did not run. */
export function getSecrets(): Secrets

/**
 * Merges values into the stored secret and its local copy. When the options name the loaded secret, or when nothing
 * is loaded, it then refreshes the env and the memory of this process. Another secret leaves them as they are.
 */
export function updateSecret(values: Secrets, options?: SecretsOptions): Promise<UpdateSecretCommandOutput>
