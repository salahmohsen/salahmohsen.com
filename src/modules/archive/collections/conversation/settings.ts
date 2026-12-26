import type { PayloadRequest } from 'payload'
import type { Connection, Control, Environment } from '../../model/conversation'
import type { WebCheck, WebAccessProvider } from '../../model/web-access'
import { setTrust, status, type Principal } from '../access/trust'
import type { Broker } from './broker'
import type { Conversations } from './sessions'
import { withhold } from './failure'

type Setting = Extract<Control, { environment: Environment } | { action: 'status' | 'checkWeb' }>
export function settings(
  chats: Conversations,
  inspect: Broker['inspect'],
  provider?: WebAccessProvider,
) {
  let lastCheck: WebCheck | undefined
  async function connection(req: PayloadRequest, actor: Principal, host: Environment) {
    const [active, live] = await Promise.all([
      status(req, actor, host),
      inspect({ environment: host }).catch(() => null),
    ])
    return {
      environment: host,
      available: !!live && (!active || live.binding === active.destination),
      configured: !!provider,
      lastCheck,
      web: active?.web,
      granted: active?.scope ?? null,
      checkedAt: Date.now(),
    } satisfies Connection
  }
  return async (req: PayloadRequest, actor: Principal, input: Setting) => {
    if (input.action === 'checkWeb') {
      if (!provider) return withhold('tool_input')
      await actor.verify()
      lastCheck = { status: await provider.checkHealth(), at: Date.now() }
    }
    if ('environment' in input) {
      const host = input.environment
      if (input.action === 'web' && input.enabled && !provider) return withhold('tool_input')
      chats.clear(host)
      const choice =
        input.action === 'web'
          ? input
          : input.action === 'grant'
            ? { scope: input.scope, destination: (await inspect({ environment: host })).binding }
            : undefined
      await setTrust(req, actor, host, choice)
      chats.clear(host)
    }
    return [await connection(req, actor, 'dashboard'), await connection(req, actor, 'telegram')]
  }
}
