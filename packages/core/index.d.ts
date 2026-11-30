/**
 * The result of updateSecret: the response of UpdateSecret in the AWS SDK. Declared here, so a project needs neither
 * the AWS SDK types nor the Node types, which the SDK types need. It fits the SDK type of the same name.
 */
export interface UpdateSecretCommandOutput {
  ARN?: string
  Name?: string
  VersionId?: string
  $metadata: {
    httpStatusCode?: number
    requestId?: string
    extendedRequestId?: string
    cfId?: string
    attempts?: number
    totalRetryDelay?: number
  }
}

/** 'multi' tries profile, default, unset, then credentials. */
export type Strategy = 'profile' | 'default' | 'unset' | 'credentials' | 'multi'

export interface Logger {
  info(...args: unknown[]): void
  warn(...args: unknown[]): void
  error(...args: unknown[]): void
  /** Used for the status lines when present. Otherwise info prints them. */
  log?(...args: unknown[]): void
}

export interface CoreOptions {
  /** Secret name or full ARN. */
  secretName: string
  region: string
  /** Default 'multi'. */
  strategy?: Strategy
  /** AWS SSO profile, for the 'profile' strategy. */
  profile?: string
  /** Credentials JSON or JS file, relative to baseDir or absolute. For the 'credentials' strategy. */
  pathToCredentials?: string
  /** Sent with updateSecret only. */
  kmsKeyId?: string
  /** Folder of the local copy, relative to baseDir or absolute. The local copy wins over AWS. */
  localDir?: string
  /** Where the search for the configuration file starts, and the base of relative paths. Default process.cwd(). */
  baseDir?: string
  /** Hides the progress lines. Status lines, warnings and errors still print. */
  silent?: boolean
  /** Default: every line goes to stderr. */
  logger?: Logger
}

export type Secrets = Record<string, unknown>

/** Loads the secret, from the local copy when there is one. Writes the local copy after a fetch. */
export function loadSecrets(options: CoreOptions): Promise<Secrets>

/** Merges values into the stored secret, and into the local copy when localDir is set. */
export function updateSecret(options: CoreOptions, values: Secrets): Promise<UpdateSecretCommandOutput>

export interface CoreLogger {
  log(...args: unknown[]): void
  info(...args: unknown[]): void
  warn(...args: unknown[]): void
  error(...args: unknown[]): void
}

export function createLogger(options?: { logger?: Logger; silent?: boolean }): CoreLogger

/** Throws when a key is missing. The log names the keys only, never a value. */
export function checkOnMandatoryKeys(object: object | undefined, mandatoryKeys: string[], log?: CoreLogger): void

export function isPlainObject(value: unknown): value is Record<string, unknown>

export const separator: string

export const STRATEGIES: readonly Strategy[]

/** The names of the configuration files, in the order they are tried. */
export const CONFIG_FILES: readonly string[]

/** Environment variable name -> option name. */
export const ENV_OPTIONS: Readonly<Record<string, keyof CoreOptions>>

/** The variable that holds the whole secret as JSON, for the child processes. */
export const JSON_VARIABLE: 'AWS_SECRETS_JSON'

/** The variable that names the secret in AWS_SECRETS_JSON: its region and name, never a value. */
export const SOURCE_VARIABLE: 'AWS_SECRETS_SOURCE'

export interface ResolveEnvironment {
  /** Default process.env. */
  env?: Record<string, string | undefined>
}

/**
 * Merges the configuration file, the options passed in code and the environment, in that order.
 * The file is the first one found in baseDir, then in each parent folder up to the repository root (the folder
 * with .git). Outside a repository, the search stops at the nearest folder with package.json, else at baseDir.
 * A relative path in a file of a parent folder starts from that folder.
 * Validates secretName, region and strategy, and the type of each option. baseDir becomes absolute.
 */
export function resolveOptions(options?: Partial<ResolvedOptions>, environment?: ResolveEnvironment): Promise<ResolvedOptions>

/** The options of resolveOptions: also the publishToEnv options of the same configuration file. */
export interface ResolvedOptions extends CoreOptions {
  /** For publishToEnv. The Mocha and Playwright wrappers read it from the configuration file. */
  override?: boolean
  /** For publishToEnv. The Mocha and Playwright wrappers read it from the configuration file. */
  allowUnsafeKeys?: string[]
}

/** Why publishToEnv skips a key: an invalid or reserved name or a value with a NUL character, an unsafe name, or a variable of another value. */
export type SkipReason = 'invalid' | 'unsafe' | 'set'

export interface PublishOptions extends ResolveEnvironment {
  /** Replace variables that someone else set. Default false. */
  override?: boolean
  /** Called for each skipped key, with the reason. Only 'set' yields to override. */
  onSkip?: (key: string, reason: SkipReason) => void
  /** The options that named the secret. Without it, AWS_SECRETS_SOURCE is removed, and no child process reuses the secret. */
  source?: Pick<CoreOptions, 'secretName' | 'region'>
  /** Unsafe key names to put in the environment all the same, such as ['NODE_OPTIONS']. See isUnsafeEnvName. */
  allowUnsafeKeys?: string[]
}

/**
 * Puts each value in the environment as text, and the whole secret in AWS_SECRETS_JSON.
 * A number or a boolean gives its text, an object or an array its JSON. A null value stays out.
 * A variable that still holds the value published last, also by a parent process, is refreshed.
 * Returns the names of the skipped keys: invalid names, unsafe names that allowUnsafeKeys does not list,
 * and variables that someone else set to another value. A skipped key stays in AWS_SECRETS_JSON.
 */
export function publishToEnv(secrets: Secrets, options?: PublishOptions): string[]

/**
 * True for a name that makes Node, npm, bash and sh, git or the system loader run code that the value names:
 * NODE_OPTIONS, NODE_PATH, BASH_ENV, SHELLOPTS, BASHOPTS, PS4, GIT_SSH, GIT_SSH_COMMAND, GIT_PROXY_COMMAND,
 * GIT_EXTERNAL_DIFF, GIT_ASKPASS, GIT_EXEC_PATH, GIT_TEMPLATE_DIR, GIT_EDITOR, GIT_SEQUENCE_EDITOR, GIT_PAGER, EDITOR,
 * VISUAL, PAGER, SSH_ASKPASS, PATH, LD_PRELOAD, LD_LIBRARY_PATH, LD_AUDIT, and every name that starts with
 * NPM_CONFIG_, DYLD_, BASH_FUNC_ or GIT_CONFIG, in any case.
 * Other programs read other names: the list cannot be complete.
 */
export function isUnsafeEnvName(name: string): boolean

/** True when this process or a parent process published the secret of the same name and region. */
export function hasSecretsFor(source: Partial<Pick<CoreOptions, 'secretName' | 'region'>> | undefined, environment?: ResolveEnvironment): boolean

export type LoadSyncResult =
  | { reused: true }
  | { reused: false; secrets: Secrets; options: Omit<ResolvedOptions, 'logger'> & Record<string, unknown> }

/**
 * Resolves the options and loads the secret in a child Node process, and waits for it.
 * reused is true when this process or a parent process already published the secret of the same name and region.
 * The options cannot hold a logger. Publishing stays with the caller.
 */
export function loadSync(options?: Omit<Partial<CoreOptions>, 'logger'> & { logger?: never } & Record<string, unknown>): LoadSyncResult

/** The secrets of this process, else the parsed AWS_SECRETS_JSON, else undefined. */
export function readSecrets(environment?: ResolveEnvironment): Secrets | undefined

export function hasSecrets(environment?: ResolveEnvironment): boolean

/** Test helper: forgets the memory, as a new process would. */
export function resetEnvState(): void
