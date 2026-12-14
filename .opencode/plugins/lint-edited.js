import { spawnSync } from 'node:child_process'
import { fileURLToPath } from 'node:url'

const script = fileURLToPath(new URL('../../scripts/agent-hooks/lint-edited.mjs', import.meta.url))

function lintReport(event) {
  const result = spawnSync('node', [script, 'opencode'], {
    input: JSON.stringify(event),
    encoding: 'utf8',
  })
  return result.stdout.trim()
}

const lintEditedFiles = {
  id: 'lint-edited-files',
  async setup(ctx) {
    await ctx.tool.hook('execute.after', (event) => {
      if (event.status !== 'completed') return
      const report = lintReport({ tool: event.tool, input: event.input })
      if (!report) return
      const content = typeof event.result.content === 'string' ? event.result.content : ''
      event.result = { ...event.result, content: `${content}\n\n${report}` }
    })
  },
  async server() {
    return {
      'tool.execute.after': async (input, output) => {
        const report = lintReport({ tool: input.tool, args: input.args })
        if (report) output.output = `${output.output}\n\n${report}`
      },
    }
  },
}

export default lintEditedFiles
