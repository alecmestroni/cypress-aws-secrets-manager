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
  /** Where aws-secrets.config.* is looked up. Default process.cwd(). */
  baseDir?: string
  silent?: boolean
  logger?: { info: (...args: any[]) => void; warn: (...args: any[]) => void; error: (...args: any[]) => void }
  /** Replace variables that already exist in process.env. Default false. */
  override?: boolean
}

export function loadSecrets(options?: SecretsOptions): Promise<Record<string, unknown>>
export function getSecrets(): Record<string, unknown>
export function updateSecret(values: Record<string, unknown>, options?: SecretsOptions): Promise<object>
