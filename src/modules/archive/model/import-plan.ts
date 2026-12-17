import type {
  correspondenceChannels,
  datePrecisions,
  entryKinds,
  languages,
  messageDirections,
  sourceTypes,
} from './archive-options'

export type EntryKind = (typeof entryKinds)[number]
export type Language = (typeof languages)[number]
export type DatePrecision = (typeof datePrecisions)[number]
export type SourceType = (typeof sourceTypes)[number]
export type MessageDirection = (typeof messageDirections)[number]
export type CorrespondenceChannel = (typeof correspondenceChannels)[number]

/** Every non-fatal finding an importer can report, counted per occurrence and never carrying text from the sources. */
export type WarningCode =
  | 'CONTACT_DUPLICATE'
  | 'CONTACT_NO_FRONTMATTER'
  | 'CONTACT_STUB_UNRESOLVED'
  | 'DIARY_DATE_INVALID'
  | 'DIARY_EMPTY_BODY'
  | 'DIARY_EXCLUDED'
  | 'DIARY_FRONTMATTER_IGNORED'
  | 'DIARY_PHOTOS_IGNORED'
  | 'ENTRY_TRASHED'
  | 'LINK_AMBIGUOUS'
  | 'LINK_MALFORMED'
  | 'LINK_NOT_SUBJECT'
  | 'MD_FOOTNOTE_LITERAL'
  | 'MD_HR_DROPPED'
  | 'PERSON_AMBIGUOUS'
  | 'SOURCE_FIELD_DROPPED'
  | 'SOURCE_LANGUAGE_UNKNOWN'

export type Warnings = Partial<Record<WarningCode, number>>

export const addWarning = (warnings: Warnings, code: WarningCode, count = 1) => {
  if (count > 0) warnings[code] = (warnings[code] ?? 0) + count
}

export const mergeWarnings = (target: Warnings, source: Warnings) => {
  for (const [code, count] of Object.entries(source)) addWarning(target, code as WarningCode, count)
}

/** A run of Markdown lines: `prose` lines keep their single line breaks, `markdown` is a heading, list or quote converted as written. */
export type MarkdownBlock = { type: 'prose' | 'markdown'; text: string }

/** A person or source an entry is about, named by the match key of its primary name or title. */
export type SubjectRef = { relationTo: 'people' | 'sources'; key: string }

export type PersonDraft = { name: string; aliases: string[]; notes: string | null }

export type SourceDraft = {
  title: string
  type: SourceType
  creator: string | null
  aliases: string[]
  language: Language | null
}

type EntryDraftBase = {
  importRef: string
  title: string
  language: Language
  occurredAt: string
  datePrecision: DatePrecision
  writtenAt: string | null
  needsReview: boolean
  subjects: SubjectRef[]
}

/** What an internal link in a body points at: a person or source by match key, or an entry by `importRef`. */
export type LinkTarget = SubjectRef | { relationTo: 'entries'; importRef: string }

type MessageDraftBase = { sentAt: string; body: string; externalId: string }

/** One message of a thread; an inbound sender is named by the `nameKey` of the bundle's sender, and is always also one of the thread's subjects. */
export type MessageDraft = MessageDraftBase &
  ({ direction: 'outbound'; fromKey: null } | { direction: 'inbound'; fromKey: string })

export type EntryDraft = EntryDraftBase &
  (
    | {
        kind: Exclude<EntryKind, 'correspondence'>
        blocks: MarkdownBlock[]
        links: Array<LinkTarget | null>
      }
    | {
        kind: 'correspondence'
        correspondence: {
          channel: CorrespondenceChannel
          threadRef: string
          messages: MessageDraft[]
        }
      }
  )

export type ChapterDraft = { label: string; startDate: string; endDate: string | null }

export type LifeEventDraft = {
  importRef: string
  title: string
  occurredAt: string
  datePrecision: DatePrecision
  sourceEntryImportRefs: string[]
}

export type ImportPlanInput = {
  people: PersonDraft[]
  sources: SourceDraft[]
  entries: EntryDraft[]
  chapters: ChapterDraft[]
  lifeEvents: LifeEventDraft[]
  retiredEntryRefs: string[]
  warnings: Warnings
}

/** Raised for a bad input that must be fixed before anything is written. */
export class ImportInputError extends Error {}

/** Raised when the importer or its environment is in a state it cannot run in, with a message that holds no input data. */
export class ImportStateError extends Error {}
