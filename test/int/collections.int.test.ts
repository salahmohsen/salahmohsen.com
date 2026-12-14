import { globSync } from 'node:fs'
import path from 'node:path'
import type { CollectionConfig } from 'payload'
import { describe, expect, it } from 'vitest'

const operations = ['create', 'read', 'update', 'delete'] as const
const entryPoints = globSync('src/{core,modules/*}/collections/index.ts')

const loadCollections = async (entry: string) =>
  ((await import(path.resolve(entry))) as { collections: CollectionConfig[] }).collections

describe('collections', () => {
  it('finds a collections entry point for core and every module that has collections', () => {
    expect(entryPoints).toContain('src/core/collections/index.ts')
  })

  it.each(entryPoints)(
    '%s gives every collection explicit access rules and an admin group',
    async (entry) => {
      for (const collection of await loadCollections(entry)) {
        expect(Object.keys(collection.access ?? {}), collection.slug).toEqual(
          expect.arrayContaining([...operations]),
        )
        expect(collection.admin?.group, collection.slug).toBeTruthy()
      }
    },
  )
})
