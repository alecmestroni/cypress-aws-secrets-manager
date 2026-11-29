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
  /** Folder of the configuration file. Default process.cwd(). */
  baseDir?: string
  /** Hides the status lines. Warnings and errors still print. Env: ENV_LOG_MODE=silent. */
  silent?: boolean
  logger?: Logger
  /** Replace variables that already exist in process.env. Default false. */
  override?: boolean
}

export type Secrets = Record<string, unknown>

/** Loads the secret, then fills process.env and AWS_SECRETS_JSON. */
export function loadSecrets(options?: SecretsOptions): Promise<Secrets>

/** Returns the secrets from memory, or from AWS_SECRETS_JSON. Throws when the setup did not run. */
export function getSecrets(): Secrets

/** Merges values into the stored secret, then refreshes the env and the memory of this process. */
export function updateSecret(values: Secrets, options?: SecretsOptions): Promise<object>
