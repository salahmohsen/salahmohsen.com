import { randomUUID } from 'node:crypto'
import { statSync } from 'node:fs'
import { mkdir, open, rm, writeFile } from 'node:fs/promises'
import { isAbsolute, join } from 'node:path'
import { ENV } from 'varlock/env'
import { z } from 'zod'

const directory = () => {
  if (ENV.DISCOVERY_PERMIT_DIR && isAbsolute(ENV.DISCOVERY_PERMIT_DIR))
    return ENV.DISCOVERY_PERMIT_DIR
  if (ENV.NODE_ENV === 'production') throw new Error('Missing private permit volume')
  return '.discovery-permits'
}

const path = (revision: string) => join(directory(), z.uuid().parse(revision))

const prepare = async () => {
  if (ENV.NODE_ENV !== 'production') await mkdir(directory(), { recursive: true, mode: 0o700 })
}

const syncDirectory = async () => {
  const handle = await open(directory(), 'r')
  try {
    await handle.sync()
  } finally {
    await handle.close()
  }
}

export const permitted = (revision: string) =>
  statSync(path(revision), { throwIfNoEntry: false })?.isFile() === true

export const revoke = async (revision: string) => {
  await prepare()
  await rm(path(revision), { force: true })
  await syncDirectory()
}

export const permit = async () => {
  const revision = randomUUID()
  await prepare()
  await writeFile(path(revision), '', { flag: 'wx', mode: 0o600 })
  await syncDirectory()
  return revision
}
