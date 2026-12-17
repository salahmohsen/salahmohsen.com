export type LinkFields = {
  linkType?: unknown
  doc?: { relationTo?: unknown; value?: unknown } | null
  newTab?: unknown
  url?: unknown
}

export type SubjectValue = { relationTo: 'people' | 'sources'; value: number | string }

type Node = Record<string, unknown>

const subjectCollections = new Set<string>(['people', 'sources'])

const isNode = (value: unknown): value is Node => typeof value === 'object' && value !== null

/** Scalar id of a relationship value: a primitive id, or the `id` of a populated document. */
export const relationId: (value: unknown) => number | string | undefined = (value) => {
  if (typeof value === 'number' || (typeof value === 'string' && value !== '')) return value
  if (isNode(value) && 'id' in value) return relationId(value.id)
  return undefined
}

/** Positive PostgreSQL integer ID, including populated relationships. */
export const positiveRelationId = (value: unknown) => {
  const raw = relationId(value)
  if (typeof raw === 'string' && !/^[1-9]\d{0,9}$/.test(raw)) return undefined
  const id = Number(raw)
  return Number.isInteger(id) && id > 0 && id <= 2_147_483_647 ? id : undefined
}

/** Only a private-media relationship can identify an archive upload. */
export const privateUploadId = (node: { relationTo?: string; value?: unknown }) =>
  node.relationTo === 'private-media' ? positiveRelationId(node.value) : undefined

const childrenOf = (node: Node) => (Array.isArray(node.children) ? node.children : [])

type BodyNode = { children?: BodyNode[]; type: string; value?: unknown; relationTo?: string }

const privateUpload = (node: BodyNode) =>
  node.type === 'upload' && node.relationTo === 'private-media'

export const privateUploads: (node: BodyNode) => BodyNode[] = (node) =>
  privateUpload(node) ? [node] : (node.children ?? []).flatMap(privateUploads)

export const pruneUploads = (node: BodyNode, missing: Set<BodyNode>) => {
  if (!node.children) return
  node.children = node.children.filter((child) => !missing.has(child))
  for (const child of node.children) pruneUploads(child, missing)
}

const walk = (node: unknown, visit: (link: Node) => void) => {
  if (!isNode(node)) return
  if (node.type === 'link') visit(node)
  for (const child of childrenOf(node)) walk(child, visit)
}

const rootOf = (body: unknown) => (isNode(body) ? body.root : undefined)

const internalDoc = (fields: LinkFields | undefined) => {
  if (fields?.linkType !== 'internal' || !isNode(fields.doc)) return undefined
  const id = relationId(fields.doc.value)
  return id === undefined || typeof fields.doc.relationTo !== 'string'
    ? undefined
    : { relationTo: fields.doc.relationTo, id }
}

/** Whether `fields` is an internal link to `relationTo` `id`. */
export const isLinkTo = (
  fields: LinkFields | undefined,
  relationTo: string,
  id: number | string,
) => {
  const doc = internalDoc(fields)
  return doc?.relationTo === relationTo && String(doc.id) === String(id)
}

/** People and sources the body links to internally, in first-appearance order, deduplicated. */
export const linkedSubjects = (body: unknown) => {
  const found = new Map<string, SubjectValue>()
  walk(rootOf(body), (link) => {
    const doc = internalDoc(link.fields as LinkFields | undefined)
    if (doc === undefined || !subjectCollections.has(doc.relationTo)) return
    const key = `${doc.relationTo}:${doc.id}`
    if (!found.has(key))
      found.set(key, { relationTo: doc.relationTo as SubjectValue['relationTo'], value: doc.id })
  })
  return [...found.values()]
}

/** `existing` subjects in their order, then each `linked` one not already present (keyed `relationTo:id`, values as scalar ids). */
export const mergeEntrySubjects = (existing: unknown, linked: SubjectValue[]) => {
  const merged = new Map<string, SubjectValue>()
  const add = (relationTo: unknown, value: unknown) => {
    const id = relationId(value)
    if (id === undefined || !subjectCollections.has(String(relationTo))) return
    const key = `${String(relationTo)}:${id}`
    if (!merged.has(key))
      merged.set(key, { relationTo: relationTo as SubjectValue['relationTo'], value: id })
  }
  for (const subject of Array.isArray(existing) ? existing : []) {
    if (isNode(subject)) add(subject.relationTo, subject.value)
  }
  for (const subject of linked) add(subject.relationTo, subject.value)
  return [...merged.values()]
}

const sameStyle = (a: Node, b: Node) =>
  (['format', 'style', 'mode', 'detail'] as const).every((key) => a[key] === b[key])

const isText = (node: unknown): node is Node & { text: string } =>
  isNode(node) && node.type === 'text' && typeof node.text === 'string'

const mergeText = (nodes: unknown[]) =>
  nodes.reduce<unknown[]>((merged, node) => {
    const last = merged.at(-1)
    if (isText(node) && isText(last) && sameStyle(node, last)) {
      merged[merged.length - 1] = { ...last, text: last.text + node.text }
    } else merged.push(node)
    return merged
  }, [])

const rewriteNode: (
  node: unknown,
  rewrite: (fields: LinkFields) => LinkFields | null,
) => unknown = (node, rewrite) => {
  if (!isNode(node) || !Array.isArray(node.children)) return node
  const rewritten = node.children.map((child) => {
    const next = rewriteNode(child, rewrite)
    if (!isNode(next) || next.type !== 'link') return { nodes: [next], unwrapped: false }
    const fields = rewrite((next.fields ?? {}) as LinkFields)
    return fields === null
      ? { nodes: childrenOf(next), unwrapped: true }
      : { nodes: [{ ...next, fields }], unwrapped: false }
  })
  const children = rewritten.flatMap(({ nodes }) => nodes)
  return {
    ...node,
    children: rewritten.some(({ unwrapped }) => unwrapped) ? mergeText(children) : children,
  }
}

/**
 * Copy of a Lexical state with every `link` node passed to `rewrite`:
 * returning fields keeps the node with them, returning `null` unwraps it into its children,
 * and adjacent text nodes with equal format, style, mode and detail are merged afterwards.
 */
export const rewriteLinks = (body: unknown, rewrite: (fields: LinkFields) => LinkFields | null) => {
  const root = rootOf(body)
  return isNode(body) && root !== undefined ? { ...body, root: rewriteNode(root, rewrite) } : body
}

/** Whether the body has an internal link to `relationTo` `id`. */
export const linksTo = (body: unknown, relationTo: string, id: number | string) => {
  let found = false
  walk(rootOf(body), (link) => {
    found ||= isLinkTo(link.fields as LinkFields | undefined, relationTo, id)
  })
  return found
}
