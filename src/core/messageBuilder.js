import { availableLanguages } from '../config/defaults.js'

/**
 * Build the system message for GPT
 * @param {string} language - The target language for commit messages
 * @returns {object} The system message object
 */
export function buildSystemMessage(language) {
  return {
    role: 'system',
    content:
      'You are an expert Git commit message writer. Generate semantic, meaningful commit messages that explain the PURPOSE and IMPACT of changes, not just what changed. ' +
      'Focus on WHY the change was made and its benefits. Write in ' +
      language +
      '. Keep messages concise but descriptive, under 72 characters for the subject line.',
  }
}

/**
 * Build the part of the prompt that asks GPT to follow the repository's style.
 *
 * Called by {@link buildUserMessage}. The user's own settings win over the
 * history: language, prefix on/off and emoji on/off stay as configured.
 *
 * @param {string[]} recentSubjects - Subject lines of recent commits
 * @param {object} settings - The user's settings
 * @param {boolean} settings.prefixEnabled - Whether the message needs a prefix
 * @param {boolean} settings.allowEmojis - Whether the message may use emojis
 * @returns {string} Empty when there are too few commits to show a pattern
 */
function buildHistorySection(recentSubjects, { prefixEnabled, allowEmojis }) {
  // One or two commits cannot show a pattern
  if (recentSubjects.length < 3) return ''

  return `Recent commit messages in this repository, newest first:
<recent_commits>
${recentSubjects.join('\n')}
</recent_commits>
If most of them share a clear style, write the new message in that style instead of the structure and example above. Style means prefix format, scope, capitalization, verb form, length, emoji use and punctuation.
If they share no clear style, ignore them.
Take only the style from them. Never copy their topic, or any issue, pull request or version number.
Keep the language you were told to write in, even if they use another one.
${prefixEnabled ? 'Always start with a prefix.' : 'Never add a type prefix, even if they have one.'}${allowEmojis ? '' : '\nNever use emojis, even if they do.'}

`
}

/**
 * Build the user message for GPT with the diff
 * @param {string} diff - The git diff content
 * @param {boolean} prefixEnabled - Whether to include conventional commit prefixes
 * @param {object} [style] - What the repository's style is based on
 * @param {string[]} [style.recentSubjects=[]] - Subject lines of recent commits
 * @param {boolean} [style.allowEmojis=true] - Whether the message may use emojis
 * @returns {object} The user message object
 */
export function buildUserMessage(
  diff,
  prefixEnabled,
  { recentSubjects = [], allowEmojis = true } = {},
) {
  const historySection = buildHistorySection(recentSubjects, {
    prefixEnabled,
    allowEmojis,
  })
  const content = prefixEnabled
    ? `Analyze the following git diff and generate a semantic commit message that explains the purpose and impact of these changes.
Use an appropriate conventional commit prefix (feat:, fix:, chore:, refactor:, perf:, test:, style:, docs:, build:, ci:, revert:) based on the type and intent of changes.
Structure: <prefix>: <what> to <achieve what benefit/fix what issue>
Example: "feat: add user authentication to improve security"

${historySection}Git diff summary:
${diff}

Commit message: `
    : `Analyze the following git diff and generate a semantic commit message that explains the purpose and impact of these changes.
Focus on the intent and benefit of the changes, not just listing what was modified.
Structure: <what was done> to <achieve what benefit/fix what issue>
Example: "Add user authentication to improve application security"

${historySection}Git diff summary:
${diff}

Commit message: `

  return {
    role: 'user',
    content,
  }
}

/**
 * Build the complete messages array for GPT
 * @param {object} options - The options
 * @param {string} options.diff - The git diff content
 * @param {string} options.language - The target language
 * @param {boolean} options.prefixEnabled - Whether to use prefixes
 * @param {string[]} [options.recentSubjects] - Subject lines of recent commits
 * @param {boolean} [options.allowEmojis] - Whether the message may use emojis
 * @returns {Array} The messages array
 */
export function buildMessages({
  diff,
  language,
  prefixEnabled,
  recentSubjects,
  allowEmojis,
}) {
  return [
    buildSystemMessage(language),
    buildUserMessage(diff, prefixEnabled, { recentSubjects, allowEmojis }),
  ]
}

/**
 * Build the fixed commit message for a commit that contains only lockfiles.
 *
 * Called by the `git gpt commit` handler instead of asking OpenAI, so it costs
 * no tokens and needs no API key.
 *
 * @param {object} options - The options
 * @param {string} options.language - The target language. One set by hand that
 *   `git gpt lang` does not offer gets the English text.
 * @param {boolean} options.prefixEnabled - Whether to add the `chore:` prefix
 * @returns {string} The commit message
 *
 * @example
 * ```js
 * buildLockfileMessage({ language: 'English', prefixEnabled: true })
 * // => 'chore: update lockfile'
 * ```
 */
export function buildLockfileMessage({ language, prefixEnabled }) {
  const { lockfileMessage } =
    availableLanguages.find((candidate) => candidate.value === language) ??
    availableLanguages[0]

  if (prefixEnabled) return `chore: ${lockfileMessage}`
  // Without a prefix the text starts the subject line, so capitalize it
  return lockfileMessage[0].toUpperCase() + lockfileMessage.slice(1)
}
