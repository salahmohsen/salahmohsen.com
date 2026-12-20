import { randomUUID } from 'node:crypto'
import { z } from 'zod'
import type { category } from '../model/invitation'

type Channel = (body: object) => Promise<Response>
type Host = {
  verifiedChat: () => symbol | undefined
  owner: Channel
  reader: Channel
  agentId: number
  dashboard?: boolean
}

type Approval = {
  entryIds: number[]
  knowledge: z.infer<typeof category>[]
  mode: 'read' | 'discover'
}

const ticket = z.object({ operation: z.uuid(), expires: z.int() })
const active = z.object({
  status: z.literal('active'),
  run: z.uuid(),
  expires: z.int(),
  remaining: z.int().positive(),
})
const toolList = z.object({
  tools: z.array(
    z.object({
      name: z.string(),
      description: z.string(),
      inputSchema: z.object({
        properties: z.record(z.string(), z.unknown()),
        required: z.array(z.string()).optional(),
      }),
    }),
  ),
})
const payload = z.record(z.string(), z.unknown())
const callResult = z.object({ isError: z.boolean().optional(), structuredContent: payload })
const stops = z.enum([
  'no_invitation',
  'grant_ended',
  'unavailable',
  'stale',
  'expired',
  'read_original_first',
])

function fail(code: string): never {
  throw new Error(code)
}

function verified(host: Host) {
  try {
    const chat = host.verifiedChat()
    if (typeof chat === 'symbol') return chat
  } catch {
    fail('unverified_chat')
  }
  return fail('unverified_chat')
}

async function post(channel: Channel, body: object, lost: string) {
  try {
    const response = await channel(body)
    if (!response.ok) return { error: 'http_error' }
    return { data: (await response.json()) as unknown }
  } catch {
    return { error: lost }
  }
}

const parse = <T>(schema: z.ZodType<T>, value: unknown) => {
  const result = schema.safeParse(value)
  return result.success ? result.data : fail('invalid_response')
}

async function rpc(reader: Channel, method: string, params: object) {
  const reply = await post(reader, { jsonrpc: '2.0', id: 1, method, params }, 'transport_error')
  if (reply.error) fail(reply.error)
  const envelope = parse(payload, reply.data)
  if (envelope.error) fail('rpc_error')
  return envelope.result
}

function publicTools(value: unknown, intent: Approval) {
  const names = ['invited_scope', 'search_originals', 'reread_original', 'close_invitation']
  if (intent.knowledge.length) names.push('invited_knowledge')
  if (intent.mode === 'discover') names.push('finish_discovery')
  const { tools } = parse(toolList, value)
  return names.map((name) => {
    const tool = tools.find((item) => item.name === name) ?? fail('method_missing')
    const properties = { ...tool.inputSchema.properties }
    delete properties.run
    if (name === 'invited_knowledge')
      properties.category = { type: 'string', enum: [...intent.knowledge] }
    const required = tool.inputSchema.required?.filter((key) => key !== 'run') ?? []
    return {
      name,
      description:
        name === 'invited_scope'
          ? 'Check the approved IDs, permissions, expiry and remaining calls.'
          : tool.description,
      inputSchema: { type: 'object', properties, required, additionalProperties: false },
    }
  })
}

function publicResult(value: unknown, privateValues: string[]) {
  const { structuredContent: data, isError } = parse(callResult, value)
  if (isError) fail(stops.safeParse(data.error).data ?? 'tool_error')
  delete data.run
  delete data.expectedContentFingerprint
  const text = JSON.stringify(data, (key, v: unknown) => {
    if (['operation', 'binding', 'run', 'proof', 'handoff'].includes(key)) fail('invalid_response')
    return v
  })
  if (privateValues.some((secret) => text.includes(secret))) fail('invalid_response')
  return { content: [{ type: 'text', text }], structuredContent: data }
}

/** One trusted owner approval. Attach only reader to the verified chat. */
export class PartnerRelay {
  readonly reader = Object.freeze({ list: this.#list.bind(this), call: this.#call.bind(this) })
  readonly #host: Host
  readonly #chat: symbol
  readonly #binding = randomUUID()
  readonly #intent: Approval
  #ticket?: z.infer<typeof ticket>
  #run?: string
  #withdrawn = false
  #tools: ReturnType<typeof publicTools> = []
  #state: 'new' | 'pending' | 'begin_unknown' | 'active' | 'stopped' | 'closed' = 'new'

  constructor(host: Host, approval: Approval) {
    this.#host = { ...host }
    this.#chat = verified(this.#host)
    this.#intent = structuredClone(approval)
  }

  #verify() {
    if (this.#withdrawn) fail('grant_ended')
    if (verified(this.#host) !== this.#chat) fail('unverified_chat')
  }

  async #owner(action: 'prepare' | 'begin' | 'status' | 'cancel') {
    const args = action === 'prepare' ? this.#intent : { operation: this.#ticket?.operation }
    const result = await post(
      this.#host.owner,
      {
        ...args,
        action,
        binding: this.#binding,
        agentId: this.#host.agentId,
      },
      action + '_unknown',
    )
    if (result.error) fail(result.error)
    return parse(payload, result.data)
  }

  async prepare() {
    this.#verify()
    if (this.#state !== 'new') fail('unavailable')
    this.#state = 'stopped'
    this.#ticket = parse(ticket, await this.#owner('prepare'))
    if (this.#withdrawn) return this.withdraw()
    this.#verify()
    this.#state = 'pending'
  }

  async start() {
    this.#verify()
    const action = this.#state === 'pending' ? 'begin' : 'status'
    if (!this.#ticket || !(this.#state === 'pending' || this.#state === 'begin_unknown'))
      fail('unavailable')
    this.#state = 'stopped'
    const receipt = await this.#owner(action).catch((error: unknown) => {
      if (error instanceof Error && error.message === 'begin_unknown') this.#state = 'begin_unknown'
      throw error
    })
    this.#verify()
    if (receipt.status === 'pending') {
      this.#state = 'pending'
      return 'pending'
    }
    if (receipt.status !== 'active') fail(stops.safeParse(receipt.status).data ?? 'unavailable')
    const grant = parse(active, receipt)
    if (grant.expires !== this.#ticket.expires || grant.expires <= Date.now()) fail('expired')
    return this.#activate(grant)
  }

  async #activate(grant: z.infer<typeof active>) {
    this.#run = grant.run
    const tools = publicTools(await rpc(this.#host.reader, 'tools/list', {}), this.#intent)
    this.#verify()
    const scope = await this.#invoke('invited_scope', {})
    this.#verify()
    if (scope.structuredContent.remaining !== grant.remaining - 1) fail('unavailable')
    this.#tools = tools
    this.#state = 'active'
    return scope.structuredContent
  }

  #check() {
    this.#verify()
    if (this.#state !== 'active')
      fail(this.#state === 'new' || this.#state === 'pending' ? 'no_invitation' : this.#state)
    if (!this.#ticket || Date.now() >= this.#ticket.expires) fail('expired')
  }

  #list() {
    this.#check()
    return structuredClone(this.#tools)
  }

  async #confirm(name: string, run: string, expires: number) {
    this.#verify()
    if (this.#host.dashboard && name !== 'close_invitation' && name !== 'finish_discovery') {
      const receipt = await this.#owner('status')
      this.#verify()
      if (receipt.status !== 'active' || receipt.run !== run || receipt.expires !== expires)
        fail('grant_ended')
    }
    if (Date.now() >= expires) fail('expired')
  }

  async #invoke(name: string, args: object) {
    const run = this.#run ?? fail('unavailable')
    const { operation, expires } = this.#ticket ?? fail('unavailable')
    const result = await rpc(this.#host.reader, 'tools/call', { name, arguments: { ...args, run } })
    await this.#confirm(name, run, expires)
    this.#verify()
    if (name === 'invited_scope') {
      const { structuredContent: data, isError } = parse(callResult, result)
      const expected = { ...this.#intent, run, expires }
      if (
        !isError &&
        Object.entries(expected).some(([k, v]) => JSON.stringify(v) !== JSON.stringify(data[k]))
      )
        fail('unavailable')
    }
    return publicResult(result, [run, operation, this.#binding])
  }

  #validate(name: string, args: Record<string, unknown>) {
    this.#check()
    const tool = this.#tools.find((item) => item.name === name) ?? fail('method_missing')
    if (Object.keys(args).some((key) => !Object.hasOwn(tool.inputSchema.properties, key)))
      fail('invalid_arguments')
    if ('entryId' in args && !this.#intent.entryIds.some((id) => id === args.entryId))
      fail('unavailable')
    if (name === 'invited_knowledge' && !this.#intent.knowledge.some((k) => k === args.category))
      fail('unavailable')
  }

  async #call(name: string, args: Record<string, unknown> = {}) {
    this.#validate(name, args)
    try {
      const result = await this.#invoke(name, args)
      this.#check()
      if (name === 'close_invitation' || name === 'finish_discovery') this.#state = 'closed'
      return result
    } catch (error) {
      if (!(error instanceof Error && error.message === 'read_original_first'))
        this.#state = 'stopped'
      throw error
    }
  }

  async withdraw() {
    this.#withdrawn = true
    this.#state = 'stopped'
    if (!this.#ticket || (await this.#owner('cancel')).status !== 'closed') fail('close_unknown')
    this.#state = 'closed'
  }
}
