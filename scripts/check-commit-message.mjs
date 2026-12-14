import { readFileSync } from 'node:fs'

const types = [
  'feat',
  'fix',
  'refactor',
  'perf',
  'test',
  'docs',
  'build',
  'ci',
  'chore',
  'style',
  'revert',
]
const header = new RegExp(`^(${types.join('|')})(\\([a-z0-9-]+\\))?!?: \\S`)
const maxLength = 72

const file = process.argv[2]
if (!file) throw new Error('Usage: check-commit-message.mjs <commit-message-file>')
const subject = readFileSync(file, 'utf8')
  .split('\n')
  .find((line) => line.trim() && !line.startsWith('#'))

if (!subject || /^(Merge|Revert|fixup!|squash!) /.test(subject)) process.exit(0)
if (!header.test(subject) || subject.length > maxLength) {
  console.error(
    `Commit subject "${subject}" must look like "<type>(<scope>)?: <summary>" in at most ${maxLength} characters (it has ${subject.length}), with type one of ${types.join(', ')}. Example: "feat(notes): add the notes module".`,
  )
  process.exit(1)
}
