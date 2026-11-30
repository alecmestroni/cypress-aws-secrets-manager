import type { UpdateSecretCommandOutput } from 'aws-secrets-manager-core'

export interface SecretsOptions {
  /** Secret name or full ARN. */
  secretName?: string
  region?: string
  strategy?: 'profile' | 'default' | 'unset' | 'credentials' | 'multi'
  profile?: string
  pathToCredentials?: string
  kmsKeyId?: string
  /** Local copy folder, relative to baseDir or absolute. */
  localDir?: string
  /** Where the search for aws-secrets.config.* starts. Default process.cwd(). */
  baseDir?: string
  /** Hides the progress lines. The status lines, warnings and errors still print. Env: ENV_LOG_MODE=silent. */
  silent?: boolean
  logger?: { info: (...args: any[]) => void; warn: (...args: any[]) => void; error: (...args: any[]) => void }
  /** Replace variables that already exist in process.env. Default false. */
  override?: boolean
  /** Unsafe key names to put in process.env all the same, such as ['NODE_OPTIONS']. Without it, a key that makes
   * programs run code (NODE_OPTIONS, BASH_ENV, PATH, LD_PRELOAD...) stays out of process.env, and in getSecrets(). */
  allowUnsafeKeys?: string[]
}

export function loadSecrets(options?: SecretsOptions): Promise<Record<string, unknown>>
/**
 * Loads the secret in a child process and waits for it, then fills process.env and AWS_SECRETS_JSON.
 * Reuses the secret that this process or a parent process loaded for the same name and region.
 * The options cannot hold a logger.
 */
export function loadSecretsSync(options?: Omit<SecretsOptions, 'logger'>): Record<string, unknown>
export function getSecrets(): Record<string, unknown>
/**
 * Merges values into the stored secret and its local copy. When the options name the loaded secret, or when nothing
 * is loaded, it then refreshes the env and the memory of this process. Another secret leaves them as they are.
 */
export function updateSecret(values: Record<string, unknown>, options?: SecretsOptions): Promise<UpdateSecretCommandOutput>
