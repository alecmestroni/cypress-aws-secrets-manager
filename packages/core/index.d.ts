import type { UpdateSecretCommandOutput } from '@aws-sdk/client-secrets-manager'

export type { UpdateSecretCommandOutput }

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
  /** Base of the relative paths. Default process.cwd(). */
  baseDir?: string
  /** Hides the progress lines. Status lines, warnings and errors still print. */
  silent?: boolean
  /** Default console. */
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

export interface ResolveEnvironment {
  /** Default process.env. */
  env?: Record<string, string | undefined>
}

/**
 * Merges the configuration file, the options passed in code and the environment, in that order.
 * Validates secretName, region and strategy. baseDir becomes absolute.
 */
export function resolveOptions(options?: Partial<CoreOptions>, environment?: ResolveEnvironment): Promise<CoreOptions>

export interface PublishOptions extends ResolveEnvironment {
  /** Replace variables that someone else set. Default false. */
  override?: boolean
}

/**
 * Puts the string values in the environment and the whole secret in AWS_SECRETS_JSON.
 * A variable that still holds the value published last, also by a parent process, is refreshed.
 * Returns the names of the skipped keys: invalid names, and variables that someone else set.
 */
export function publishToEnv(secrets: Secrets, options?: PublishOptions): string[]

/** The secrets of this process, else the parsed AWS_SECRETS_JSON, else undefined. */
export function readSecrets(environment?: ResolveEnvironment): Secrets | undefined

export function hasSecrets(environment?: ResolveEnvironment): boolean

/** Test helper: forgets the memory, as a new process would. */
export function resetEnvState(): void
