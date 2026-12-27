import { serve } from 'srvx'

import server from '../../../scripts/serve.mjs'

await serve({
  ...server,
  gracefulShutdown: true,
  silent: true,
  error: (error) => (error instanceof Response ? error : new Response(null, { status: 500 })),
}).ready()
