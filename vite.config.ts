import { withPayload } from '@payloadcms/tanstack-start'
import tailwindcss from '@tailwindcss/vite'
import { tanstackStart } from '@tanstack/react-start/plugin/vite'
import viteReact from '@vitejs/plugin-react'
import rsc from '@vitejs/plugin-rsc'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import { defineConfig } from 'vite'

const __dirname = path.dirname(fileURLToPath(import.meta.url))

export default defineConfig(
  withPayload(
    ({ pluginOptions }) => ({
      environments: {
        ssr: { build: { rolldownOptions: { output: { entryFileNames: 'server.js' } } } },
      },
      plugins: [
        tailwindcss(),
        rsc(pluginOptions.rsc),
        tanstackStart({
          ...pluginOptions.tanstackStart,
          server: {
            ...pluginOptions.tanstackStart.server,
            entry: './core/server/entry.ts',
          },
          importProtection: {
            ...pluginOptions.tanstackStart.importProtection,
            client: {
              ...pluginOptions.tanstackStart.importProtection?.client,
              specifiers: [
                ...(pluginOptions.tanstackStart.importProtection?.client?.specifiers ?? []),
                '@tanstack/react-start/server',
                'payload',
                '@payload-config',
                '@payloadcms/db-postgres',
                /^varlock(\/|$)/,
              ],
              files: [
                ...(pluginOptions.tanstackStart.importProtection?.client?.files ?? []),
                '**/*.server.*',
                '**/src/modules/*/collections/**',
                '**/src/modules/*/server/**',
                '**/src/core/collections/**',
                '**/src/core/server/**',
              ],
              excludeFiles: [
                ...(pluginOptions.tanstackStart.importProtection?.client?.excludeFiles ?? []),
                '**/*.functions.ts',
              ],
            },
          },
        }),
        viteReact(pluginOptions.react),
      ],
      resolve: {
        alias: {
          '@/': `${path.resolve(__dirname, 'src')}/`,
        },
      },
      server: {
        port: 3000,
        warmup: {
          clientFiles: [
            './src/app/__root.tsx',
            './src/app/_payload.tsx',
            './src/app/_payload/admin.index.tsx',
            './src/app/_payload/admin.$.tsx',
          ],
        },
      },
    }),
    { payloadConfigPath: path.resolve(__dirname, 'src', 'payload.config.ts') },
  ),
)
