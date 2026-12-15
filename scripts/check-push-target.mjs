import { readFileSync } from 'node:fs'

const [remoteName, remoteUrl = ''] = process.argv.slice(2)
if (!/^(https?:|ssh:|git@)/.test(remoteUrl)) process.exit(0)

const pushesMain = readFileSync(0, 'utf8')
  .split('\n')
  .some((line) => line.split(' ')[2] === 'refs/heads/main')

if (pushesMain) {
  console.error(
    `Refusing to push to main on "${remoteName}": main only changes through a pull request. Push a feature branch (git push -u ${remoteName} <branch>) and open a pull request.`,
  )
  process.exit(1)
}
