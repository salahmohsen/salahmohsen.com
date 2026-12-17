import config from '@payload-config'
import { getPayload, ValidationError } from 'payload'

import { parseImportArgs } from '../model/import-args'
import { ImportInputError, ImportStateError } from '../model/import-plan'
import { runImport } from './archive-import'
import { obsidianPlan, timelineImportPlan } from './archive-import-input'

const databaseLabel = () => {
  const raw = process.env.DATABASE_URL
  if (!URL.canParse(raw)) return 'unknown'
  const url = new URL(raw)
  return `${url.hostname}:${url.port}${url.pathname}`
}

const failureLine = (error: unknown) => {
  if (error instanceof ImportInputError) return `input error: ${error.message}`
  if (error instanceof ImportStateError) return `state error: ${error.message}`
  if (error instanceof ValidationError) {
    return `ValidationError at ${error.data.errors.map((entry) => entry.path).join(',')}`
  }
  const code = (value: unknown) =>
    typeof value === 'object' && value !== null && 'code' in value ? String(value.code) : ''
  const cause =
    typeof error === 'object' && error !== null && 'cause' in error ? error.cause : undefined
  return `${error instanceof Error ? error.constructor.name : typeof error} ${code(error)} ${code(cause)}`.trim()
}

const main = async () => {
  const at = process.argv.findIndex((arg) => /archive-import\.cli\.[tj]s$/.test(arg))
  const args = parseImportArgs(process.argv.slice(at + 1))
  const plan =
    args.importer === 'obsidian' ? await obsidianPlan(args) : await timelineImportPlan(args)
  const payload = await getPayload({ config })
  try {
    const summary = await runImport(payload, plan, args.apply)
    const mode = args.apply ? 'apply' : 'dry-run'
    process.stdout.write(
      `${JSON.stringify({ importer: args.importer, mode, database: databaseLabel(), ...summary })}\n`,
    )
  } finally {
    await payload.destroy()
  }
}

await main().catch((error: unknown) => {
  process.stderr.write(`${failureLine(error)}\n`)
  process.exitCode = error instanceof ImportInputError ? 2 : 1
})
