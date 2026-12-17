import { mkdir, mkdtemp, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { dirname, join } from 'node:path'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'

import { ImportInputError } from '../model/import-plan'
import { obsidianPlan } from './archive-import-input'

describe('obsidianPlan', () => {
  let vault: string

  const write = async (path: string, text: string) => {
    await mkdir(dirname(join(vault, path)), { recursive: true })
    await writeFile(join(vault, path), text)
  }
  const plan = () =>
    obsidianPlan({ importer: 'obsidian', apply: false, vault, timeZone: 'UTC', extraSources: [] })

  beforeEach(async () => {
    vault = await mkdtemp(join(tmpdir(), 'archive-input-'))
    await write('6- Diary/2001/2001-01-01.md', 'text')
  })

  afterEach(() => rm(vault, { recursive: true, force: true }))

  it('treats missing optional folders and the missing dream index as empty', async () => {
    const result = await plan()
    expect(result.entries).toHaveLength(1)
    expect(result.people).toEqual([])
    expect(result.sources).toEqual([])
  })

  it('reads direct children of contacts and books and every depth of the diary', async () => {
    await write('Contacts/Top.md', '---\naliases:\n---\n')
    await write('Contacts/Sub/Deep.md', '---\naliases:\n---\n')
    await write('1- Source Material/Books/Sub/Deep Book.md', '---\nauthor: x\n---\n')
    await write('6- Diary/2001/Sub/2001-01-02.md', 'text')
    const result = await plan()
    expect(result.people.map((person) => person.name)).toEqual(['Top'])
    expect(result.sources).toEqual([])
    expect(result.entries).toHaveLength(2)
  })

  it('fails with a sanitized error when an optional folder exists but cannot be listed', async () => {
    await write('Contacts', 'a file where a folder belongs')
    const error = await plan().catch((caught: unknown) => caught)
    expect(error).toBeInstanceOf(ImportInputError)
    expect((error as Error).message).toBe('a vault folder cannot be read')
  })

  it('fails with a sanitized error when the dream index exists but cannot be read', async () => {
    await mkdir(join(vault, '3- indexes/Dreams.md'), { recursive: true })
    const error = await plan().catch((caught: unknown) => caught)
    expect(error).toBeInstanceOf(ImportInputError)
    expect((error as Error).message).toBe('the dream index cannot be read')
  })
})
