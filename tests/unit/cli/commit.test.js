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

const git = (...args) => execFileSync('git', args, { encoding: 'utf8' }).trim()

const stage = (file, content) => {
  fs.mkdirSync(path.dirname(file), { recursive: true })
  fs.writeFileSync(file, content)
  git('add', file)
}

const createConfig = (values) => ({ get: (key) => values[key] })

describe('git gpt commit with lockfiles', () => {
  let originalDir
  let repoDir

  beforeEach(() => {
    originalDir = process.cwd()
    repoDir = fs.mkdtempSync(path.join(os.tmpdir(), 'git-gpt-commit-lockfile-'))
    process.chdir(repoDir)
    git('init')
    git('config', 'user.name', 'Test User')
    git('config', 'user.email', 'test@example.com')
    git('config', 'commit.gpgsign', 'false')
    vi.spyOn(console, 'log').mockImplementation(() => {})
    confirm.mockResolvedValue(true)
    generateCompletion.mockResolvedValue('feat: add greeting')
  })

  afterEach(() => {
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
