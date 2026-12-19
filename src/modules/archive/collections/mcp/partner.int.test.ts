import { expect, it } from 'vitest'
import { archiveMcp } from '../../../../../test/archive-mcp.test-utils'

const archive = archiveMcp({ scopedReader: true })

it('serves six opt-in workflows without requiring a thesis or broad reader', async () => {
  const rpc = (method: string, params = {}) =>
    archive.post({ jsonrpc: '2.0', id: 1, method, params })
  const prompts = (await rpc('prompts/list')).result.prompts
  expect(prompts.map((item: { name: string }) => item.name).sort()).toEqual([
    'archive_blind_auditor',
    'archive_discovery',
    'archive_evaluator',
    'archive_extraction',
    'archive_synthesis',
    'archive_thinking_partner',
  ])
  for (const { name } of prompts) {
    const { result } = await rpc('prompts/get', { name, arguments: {} })
    expect(result.messages).toHaveLength(1)
    const [message] = result.messages
    expect(message.role).toBe('user')
    expect(message.content.text).toContain('no prior account')
    expect(message.content.text).toContain('reread_original')
    expect(message.content.text).not.toContain('read_original_context')
  }
})
