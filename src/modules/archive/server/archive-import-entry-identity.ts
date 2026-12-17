import type { Entry } from '@/payload-types'

import { ImportInputError, ImportStateError, type EntryDraft } from '../model/import-plan'
import { findAll, type ImportContext } from './archive-import-context'

/** Index stored entries, refusing multiple rows for a single import identity, including trash. */
export const entriesByRef = async (context: ImportContext, refs: string[]) => {
  const byRef = new Map<string, Entry>()
  if (!refs.length) return byRef
  const docs = await findAll(context, 'entries', { 'processing.importRef': { in: refs } })
  for (const doc of docs) {
    const ref = doc.processing?.importRef
    if (!ref) continue
    if (byRef.has(ref)) throw new ImportStateError('two entries share one importRef')
    byRef.set(ref, doc)
  }
  return byRef
}

const checkIdentity = (doc: Entry, draft: EntryDraft) => {
  if (doc.kind !== draft.kind)
    throw new ImportStateError('entry importRef belongs to a different kind')
  if (draft.kind !== 'correspondence') return
  if (doc.deletedAt) throw new ImportStateError('replacement thread is trashed')
  if (
    doc.correspondence?.threadRef !== draft.importRef ||
    doc.correspondence.channel !== draft.correspondence.channel
  ) {
    throw new ImportStateError('stored thread reference does not match its importRef')
  }
}

/** Reject duplicate drafts and conflicting stored identities before resolving links or writing entries. */
export const entriesForDrafts = async (context: ImportContext, drafts: EntryDraft[]) => {
  const refs = drafts.map((draft) => draft.importRef)
  if (new Set(refs).size !== refs.length) throw new ImportInputError('duplicate draft importRef')
  const stored = await entriesByRef(context, refs)
  for (const draft of drafts) {
    const doc = stored.get(draft.importRef)
    if (doc) checkIdentity(doc, draft)
  }
  return stored
}
