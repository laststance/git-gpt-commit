import { describe, expect, it, test } from 'vitest'

import {
  buildLockfileMessage,
  buildMessages,
  buildSystemMessage,
  buildUserMessage,
} from '../../../src/core/messageBuilder.js'

describe('messageBuilder', () => {
  describe('buildSystemMessage', () => {
    it('includes the language in the message', () => {
      const message = buildSystemMessage('English')
      expect(message.role).toBe('system')
      expect(message.content).toContain('Write in English')
    })

    it('works with different languages', () => {
      const message = buildSystemMessage('日本語')
      expect(message.content).toContain('Write in 日本語')
    })
  })

  describe('buildUserMessage', () => {
    const sampleDiff = '+function hello() { return "world" }'

    it('includes conventional commit prefixes when enabled', () => {
      const message = buildUserMessage(sampleDiff, true)
      expect(message.role).toBe('user')
      expect(message.content).toContain('conventional commit prefix')
      expect(message.content).toContain('feat:')
      expect(message.content).toContain('fix:')
      expect(message.content).toContain(sampleDiff)
    })

    it('excludes conventional commit prefixes when disabled', () => {
      const message = buildUserMessage(sampleDiff, false)
      expect(message.role).toBe('user')
      expect(message.content).not.toContain('conventional commit prefix')
      expect(message.content).toContain(sampleDiff)
    })
  })

  describe('style of recent commits', () => {
    const recentSubjects = [
      'feat(auth): add login form',
      'fix(cart): stop double checkout',
      'docs(api): describe rate limits',
    ]

    test('asks for the style of recent commits when there are enough to show a pattern', () => {
      // Act
      const message = buildUserMessage('+const a = 1', true, { recentSubjects })

      // Assert
      expect(message.content).toContain('fix(cart): stop double checkout')
      expect(message.content).toContain('If most of them share a clear style')
    })

    test('leaves history out of the prompt when two commits are all there is', () => {
      // Act
      const message = buildUserMessage('+const a = 1', true, {
        recentSubjects: ['feat(auth): add login form', 'first commit'],
      })

      // Assert
      expect(message.content).not.toContain('recent_commits')
      expect(message.content).not.toContain('add login form')
    })

    test('keeps prefix off and emoji off settings even when the history uses both', () => {
      // Act
      const message = buildUserMessage('+const a = 1', false, {
        recentSubjects,
        allowEmojis: false,
      })

      // Assert
      expect(message.content).toContain('Never add a type prefix')
      expect(message.content).toContain('Never use emojis')
    })
  })

  describe('buildMessages', () => {
    it('returns array with system and user messages', () => {
      const messages = buildMessages({
        diff: 'test diff',
        language: 'English',
        prefixEnabled: true,
      })

      expect(messages).toHaveLength(2)
      expect(messages[0].role).toBe('system')
      expect(messages[1].role).toBe('user')
    })

    it('passes correct options to each message builder', () => {
      const messages = buildMessages({
        diff: 'my diff content',
        language: 'Français',
        prefixEnabled: false,
      })

      expect(messages[0].content).toContain('Write in Français')
      expect(messages[1].content).toContain('my diff content')
      expect(messages[1].content).not.toContain('conventional commit prefix')
    })
  })

  describe('buildLockfileMessage', () => {
    test('follows the saved language and prefix settings', () => {
      // Act
      const messages = [
        buildLockfileMessage({ language: 'English', prefixEnabled: true }),
        buildLockfileMessage({ language: 'English', prefixEnabled: false }),
        buildLockfileMessage({ language: '日本語', prefixEnabled: true }),
      ]

      // Assert
      expect(messages).toEqual([
        'chore: update lockfile',
        'Update lockfile',
        'chore: lockfile を更新',
      ])
    })

    test('falls back to English for a language that git gpt lang does not offer', () => {
      // Act
      const message = buildLockfileMessage({
        language: 'Klingon',
        prefixEnabled: true,
      })

      // Assert
      expect(message).toBe('chore: update lockfile')
    })
  })
})
