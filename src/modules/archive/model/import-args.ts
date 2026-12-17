import { sourceTypes } from './archive-options'
import { ImportInputError, type SourceType } from './import-plan'
import { isTimeZone } from './obsidian-timezone'

type ExtraSourceArg = { type: SourceType | undefined; path: string }

export type ImportArgs =
  | {
      importer: 'obsidian'
      apply: boolean
      vault: string
      timeZone: string
      extraSources: ExtraSourceArg[]
    }
  | { importer: 'timeline'; apply: boolean; bundle: string }

const valueFlags = {
  obsidian: ['--vault', '--extra-source-file', '--timezone'],
  timeline: ['--bundle'],
} as const

const typedPath = /^([a-z]{2,}):(.+)$/s

const parseExtraSource = (value: string) => {
  const [, prefix, path] = typedPath.exec(value) ?? []
  if (prefix === undefined || path === undefined)
    return { type: undefined, path: value } satisfies ExtraSourceArg
  if (!(sourceTypes as readonly string[]).includes(prefix)) {
    throw new ImportInputError('--extra-source-file has an unknown source type')
  }
  return { type: prefix as SourceType, path } satisfies ExtraSourceArg
}

const collect = (importer: 'obsidian' | 'timeline', args: string[]) => {
  const accepted = new Set<string>(valueFlags[importer])
  const values = new Map<string, string[]>()
  const flags = new Set<string>()
  for (let at = 0; at < args.length; at++) {
    const flag = args[at] ?? ''
    if (flag === '--dry-run' || flag === '--apply') flags.add(flag)
    else if (accepted.has(flag)) {
      const value = args[++at]
      if (value === undefined) throw new ImportInputError(`${flag} needs a value`)
      values.set(flag, [...(values.get(flag) ?? []), value])
    } else throw new ImportInputError('unknown argument')
  }
  return { values, flags }
}

const single = (values: Map<string, string[]>, flag: string) => {
  const [value, ...extra] = values.get(flag) ?? []
  if (value === undefined || extra.length > 0)
    throw new ImportInputError(`${flag} must be given once`)
  return value
}

const timeZoneOf = (values: Map<string, string[]>) => {
  const [timeZone = 'UTC', ...extra] = values.get('--timezone') ?? []
  if (extra.length > 0 || !isTimeZone(timeZone)) {
    throw new ImportInputError('--timezone must be given once and name an IANA time zone')
  }
  return timeZone
}

/**
 * Parses `obsidian|timeline` and its flags by hand, because a value like `- Inbox/note.md` starts with a dash and `parseArgs` rejects it.
 * Dry run is the default; `--dry-run` and `--apply` together are an error.
 * `--timezone` (obsidian only, default `UTC`) must name a time zone the runtime knows.
 */
export const parseImportArgs = (argv: string[]) => {
  const [importer, ...rest] = argv
  if (importer !== 'obsidian' && importer !== 'timeline') {
    throw new ImportInputError('the first argument must be obsidian or timeline')
  }
  const { values, flags } = collect(importer, rest)
  if (flags.has('--dry-run') && flags.has('--apply')) {
    throw new ImportInputError('--dry-run and --apply cannot be combined')
  }
  const apply = flags.has('--apply')
  if (importer === 'timeline')
    return { importer, apply, bundle: single(values, '--bundle') } satisfies ImportArgs
  return {
    importer,
    apply,
    vault: single(values, '--vault'),
    timeZone: timeZoneOf(values),
    extraSources: (values.get('--extra-source-file') ?? []).map(parseExtraSource),
  } satisfies ImportArgs
}
