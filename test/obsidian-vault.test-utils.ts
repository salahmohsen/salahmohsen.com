import { parseObsidianVault } from '@/modules/archive/model/obsidian-vault'

export const note = (path: string, text = '') => ({ path, text })

export const diary = (name: string, text: string) => note(`6- Diary/1901/${name}`, text)

export const parse = (
  files: ReturnType<typeof note>[],
  extra: Parameters<typeof parseObsidianVault>[1] = [],
  timeZone = 'UTC',
) => parseObsidianVault(files, extra, timeZone)
