import {
  execFile as originalExecFile,
  execFileSync,
  execSync,
} from 'child_process'
import path from 'path'
import { promisify } from 'util'

import { GitError, NoChangesError } from './errors.js'

const execFile = promisify(originalExecFile)

/**
 * Lockfiles written by package managers. Their content never goes to OpenAI,
 * because it is long and says nothing about why the change was made.
 *
 * These are exact file names, matched in any directory. A pattern such as
 * `*lock.json` would also hide source files like WordPress's `block.json`.
 */
const lockfileNames = [
  // JavaScript
  'package-lock.json',
  'npm-shrinkwrap.json',
  'pnpm-lock.yaml',
  'yarn.lock',
  'bun.lock',
  'bun.lockb',
  'deno.lock',
  // Python
  'poetry.lock',
  'uv.lock',
  'pdm.lock',
  'pixi.lock',
  'Pipfile.lock',
  // Other languages
  'Cargo.lock',
  'Gemfile.lock',
  'composer.lock',
  'go.sum',
  'mix.lock',
  'pubspec.lock',
  'packages.lock.json',
  'gradle.lockfile',
  'Package.resolved',
  'Podfile.lock',
  // Infrastructure
  'flake.lock',
  'Chart.lock',
  '.terraform.lock.hcl',
]

/**
 * Run `git diff --cached` with extra arguments and return its output.
 *
 * @param {string[]} args - Arguments added after `git diff --cached`
 * @returns {Promise<string>} The raw output
 * @throws {GitError} When git command fails
 */
async function runStagedDiff(args) {
  try {
    const { stdout } = await execFile('git', ['diff', '--cached', ...args])
    return stdout
  } catch (error) {
    throw new GitError(`Failed to get git diff: ${error.message}`)
  }
}

/**
 * Check whether every staged file is a lockfile.
 *
 * Called first by the `git gpt commit` handler. When it returns true, the
 * handler uses a fixed message and skips OpenAI. It reads file names only, and
 * covers the whole repository even when run from a subdirectory, because
 * `git commit` commits all staged files.
 *
 * @returns {Promise<boolean>} False when nothing is staged
 * @throws {GitError} When git command fails
 */
export async function hasOnlyLockfilesStaged() {
  // --no-renames lists both names, so renaming a source file to a lockfile name is not hidden
  const stdout = await runStagedDiff(['--name-only', '--no-renames', '-z'])
  const files = stdout.split('\0').filter(Boolean)
  return (
    files.length > 0 &&
    files.every((file) => lockfileNames.includes(path.posix.basename(file)))
  )
}

/**
 * Get the staged diff without the content of any lockfile.
 *
 * Called by the `git gpt commit` handler to build the OpenAI request. It covers
 * the whole repository even when run from a subdirectory, because `git commit`
 * commits all staged files.
 *
 * @returns {Promise<string>} The staged diff content
 * @throws {NoChangesError} When there are no staged changes
 * @throws {GitError} When git command fails
 */
export async function getStagedDiff() {
  const stdout = await runStagedDiff([
    '--',
    // `:/` and `top` start from the repository root, not the current directory
    ':/',
    ...lockfileNames.map((name) => `:(top,exclude,glob)**/${name}`),
  ])
  const diff = stdout.trim()
  if (diff.length === 0) {
    throw new NoChangesError()
  }
  return diff
}

/**
 * Get the subject lines of the 20 newest commits, newest first.
 *
 * Called by the `git gpt commit` handler so the new message can follow the
 * style this repository already uses. Merge commits are left out because git
 * writes them. Each subject is cut at 100 columns to keep the request small.
 *
 * @returns {Promise<string[]>} Empty when the repository has no commits yet
 */
export async function getRecentCommitSubjects() {
  try {
    const { stdout } = await execFile('git', [
      'log',
      '--no-merges',
      '--max-count=20',
      // log.showSignature would print signature checks between the subjects
      '--no-show-signature',
      '--format=%<(100,trunc)%s',
    ])
    return stdout
      .split('\n')
      .map((subject) => subject.trim())
      .filter(Boolean)
  } catch {
    // git log fails before the first commit. History only helps style, so go on without it.
    return []
  }
}

/**
 * Create a git commit with the given message.
 *
 * Called by the `git gpt commit` handler after the user confirms the generated
 * message. The message comes from the model, so it is handed to git as an
 * argument without a shell: `$(...)`, `$VAR` or `;` in it stay literal text
 * instead of being run.
 *
 * @param {string} message - The commit message
 * @throws {GitError} When git commit fails
 *
 * @example
 * ```js
 * executeCommit('feat: add login form')
 * ```
 */
export function executeCommit(message) {
  try {
    // No shell: model output must never be parsed as shell syntax
    execFileSync('git', ['commit', '-m', message])
  } catch (error) {
    throw new GitError(`Failed to commit: ${error.message}`)
  }
}

/**
 * Check if the current directory is a git repository
 * @returns {boolean} True if in a git repository
 */
export function isGitRepository() {
  try {
    execSync('git rev-parse --is-inside-work-tree', { stdio: 'ignore' })
    return true
  } catch {
    return false
  }
}
