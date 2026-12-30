import { execFileSync } from 'child_process'
import fs from 'fs'
import os from 'os'
import path from 'path'

import { afterEach, beforeEach, describe, expect, test, vi } from 'vitest'

import { createCommitCommand } from '../../../src/cli/commands/commit.js'
import {
  createClient,
  generateCompletion,
} from '../../../src/services/openai.js'
import { confirm } from '../../../src/services/prompt.js'

// These tests run real git in a temporary repository. Only OpenAI and the prompt are fake.
vi.unmock('child_process')
vi.unmock('fs')
vi.mock('../../../src/services/openai.js', () => ({
  createClient: vi.fn(),
  generateCompletion: vi.fn(),
}))
vi.mock('../../../src/services/prompt.js', () => ({ confirm: vi.fn() }))

// Each test starts git many times, which can pass the default 5 seconds on a busy machine
vi.setConfig({ testTimeout: 20_000, hookTimeout: 20_000 })

const git = (...args) => execFileSync('git', args, { encoding: 'utf8' }).trim()

const stage = (file, content) => {
  fs.mkdirSync(path.dirname(file), { recursive: true })
  fs.writeFileSync(file, content)
  git('add', file)
}

const createConfig = (values) => ({ get: (key) => values[key] })

describe('git gpt commit', () => {
  let originalDir
  let repoDir

  beforeEach(() => {
    originalDir = process.cwd()
    repoDir = fs.mkdtempSync(path.join(os.tmpdir(), 'git-gpt-commit-lockfile-'))
    process.chdir(repoDir)
    // Ignore the developer's own git config, such as commit signing
    vi.stubEnv('GIT_CONFIG_GLOBAL', os.devNull)
    vi.stubEnv('GIT_AUTHOR_NAME', 'Test User')
    vi.stubEnv('GIT_AUTHOR_EMAIL', 'test@example.com')
    vi.stubEnv('GIT_COMMITTER_NAME', 'Test User')
    vi.stubEnv('GIT_COMMITTER_EMAIL', 'test@example.com')
    git('init')
    vi.spyOn(console, 'log').mockImplementation(() => {})
    confirm.mockResolvedValue(true)
    generateCompletion.mockResolvedValue('feat: add greeting')
  })

  afterEach(() => {
    vi.unstubAllEnvs()
    process.chdir(originalDir)
    fs.rmSync(repoDir, { recursive: true, force: true })
  })

  test('commits a lockfile-only change with the fixed message, without an API key or an OpenAI call', async () => {
    // Arrange
    stage('pnpm-lock.yaml', 'lockfileVersion: 9')
    stage('apps/web/yarn.lock', '# yarn lockfile v1')
    const commit = createCommitCommand({
      config: createConfig({
        apiKey: null,
        language: 'English',
        prefixEnabled: true,
      }),
    })

    // Act
    await commit()

    // Assert
    expect(git('log', '-1', '--format=%s')).toBe('chore: update lockfile')
    expect(createClient).not.toHaveBeenCalled()
    expect(generateCompletion).not.toHaveBeenCalled()
  })

  test('uses the fixed message for a root lockfile when run from a subdirectory', async () => {
    // Arrange
    stage('pnpm-lock.yaml', 'lockfileVersion: 9')
    fs.mkdirSync('apps/web', { recursive: true })
    process.chdir('apps/web')
    const commit = createCommitCommand({
      config: createConfig({ language: 'English', prefixEnabled: true }),
    })

    // Act
    await commit()

    // Assert
    expect(git('log', '-1', '--format=%s')).toBe('chore: update lockfile')
  })

  test('sends OpenAI the source change but no lockfile content when both are staged', async () => {
    // Arrange
    stage('src/greet.js', 'SOURCE_CONTENT')
    stage('pnpm-lock.yaml', 'PNPM_LOCK_CONTENT')
    stage('package-lock.json', 'NPM_LOCK_CONTENT')
    stage('yarn.lock', 'YARN_LOCK_CONTENT')
    stage('bun.lock', 'BUN_LOCK_CONTENT')
    stage('crates/app/Cargo.lock', 'CARGO_LOCK_CONTENT')
    const commit = createCommitCommand({
      config: createConfig({
        apiKey: 'test-key',
        model: 'gpt-6-luna',
        language: 'English',
        prefixEnabled: true,
        allowEmojis: true,
      }),
    })

    // Act
    await commit()

    // Assert
    const sentText = JSON.stringify(generateCompletion.mock.calls[0][1])
    expect(sentText).toContain('SOURCE_CONTENT')
    expect(sentText).not.toContain('LOCK_CONTENT')
    expect(git('log', '-1', '--format=%s')).toBe('feat: add greeting')
  })

  test('shows OpenAI the subjects of recent commits, without merge commits, so the message can follow their style', async () => {
    // Arrange
    git('commit', '--allow-empty', '-m', 'feat(auth): add login form')
    git('commit', '--allow-empty', '-m', 'fix(cart): stop double checkout')
    git('switch', '-c', 'side')
    git('commit', '--allow-empty', '-m', 'docs(api): describe limits')
    git('switch', '-')
    git('merge', '--no-ff', 'side', '-m', 'MERGE_SUBJECT')
    stage('src/greet.js', 'SOURCE_CONTENT')
    const commit = createCommitCommand({
      config: createConfig({
        apiKey: 'test-key',
        model: 'gpt-6-luna',
        language: 'English',
        prefixEnabled: true,
        allowEmojis: true,
      }),
    })

    // Act
    await commit()

    // Assert
    const sentText = JSON.stringify(generateCompletion.mock.calls[0][1])
    expect(sentText).toContain('feat(auth): add login form')
    expect(sentText).toContain('fix(cart): stop double checkout')
    expect(sentText).toContain('docs(api): describe limits')
    expect(sentText).not.toContain('MERGE_SUBJECT')
  })

  test('describes staged files outside the current directory when run from a subdirectory, still without lockfile content', async () => {
    // Arrange
    stage('root.js', 'ROOT_CONTENT')
    stage('packages/api/index.js', 'SIBLING_CONTENT')
    stage('apps/web/page.js', 'CURRENT_DIR_CONTENT')
    stage('pnpm-lock.yaml', 'ROOT_LOCK_CONTENT')
    stage('packages/api/yarn.lock', 'SIBLING_LOCK_CONTENT')
    stage('apps/web/bun.lock', 'CURRENT_DIR_LOCK_CONTENT')
    process.chdir('apps/web')
    const commit = createCommitCommand({
      config: createConfig({
        apiKey: 'test-key',
        model: 'gpt-6-luna',
        language: 'English',
        prefixEnabled: true,
        allowEmojis: true,
      }),
    })

    // Act
    await commit()

    // Assert
    const sentText = JSON.stringify(generateCompletion.mock.calls[0][1])
    expect(sentText).toContain('ROOT_CONTENT')
    expect(sentText).toContain('SIBLING_CONTENT')
    expect(sentText).toContain('CURRENT_DIR_CONTENT')
    expect(sentText).not.toContain('LOCK_CONTENT')
  })

  test('still describes block.json with OpenAI, because it only looks like a lockfile name', async () => {
    // Arrange
    stage('blocks/hero/block.json', 'BLOCK_JSON_CONTENT')
    const commit = createCommitCommand({
      config: createConfig({
        apiKey: 'test-key',
        model: 'gpt-6-luna',
        language: 'English',
        prefixEnabled: true,
        allowEmojis: true,
      }),
    })

    // Act
    await commit()

    // Assert
    const sentText = JSON.stringify(generateCompletion.mock.calls[0][1])
    expect(sentText).toContain('BLOCK_JSON_CONTENT')
  })
})
