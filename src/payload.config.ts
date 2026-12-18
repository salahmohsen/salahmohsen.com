import 'varlock/auto-load'

import { postgresAdapter } from '@payloadcms/db-postgres'
import { resendAdapter } from '@payloadcms/email-resend'
import { mcpPlugin } from '@payloadcms/plugin-mcp'
import { lexicalEditor } from '@payloadcms/richtext-lexical'
import { s3Storage } from '@payloadcms/storage-s3'
import { sharpTransformer, type SharpCollectionConfig } from '@payloadcms/transformer-sharp'
import path from 'path'
import { buildConfig } from 'payload'
import sharp from 'sharp'
import { fileURLToPath } from 'url'
import { ENV } from 'varlock/env'

import {
  collections as coreCollections,
  localization,
  mcpConfig,
  privateAccess,
  PrivateMedia,
  Users,
} from './core/collections'
import {
  addClaimSearchIndexes,
  archiveMcpTools,
  archivePrompts,
  archiveSynthesisTools,
  collections as archiveCollections,
  globals as archiveGlobals,
  captureEndpoint,
  providerEndpoints,
} from './modules/archive/collections'
import { migrations } from './migrations'

const dirname = path.dirname(fileURLToPath(import.meta.url))

const webp = { format: 'webp', options: { quality: 80 } } as const
const mediaSharp = {
  variants: [
    {
      name: 'thumbnail',
      width: 400,
      height: 300,
      fit: 'cover',
      withoutEnlargement: true,
      formatOptions: webp,
    },
    { name: 'card', width: 768, withoutEnlargement: true, formatOptions: webp },
    {
      name: 'hero',
      width: 1920,
      withoutEnlargement: true,
      formatOptions: { format: 'webp', options: { quality: 82 } },
    },
  ],
} satisfies SharpCollectionConfig
const imageTransformer = sharpTransformer({ sharp, collections: { media: mediaSharp } })
const { canTransform } = imageTransformer

const collections = [...coreCollections, ...archiveCollections]

const r2Enabled = ENV.STORAGE === 'r2'

const r2Client = (accessKeyId: string | undefined, secretAccessKey: string | undefined) =>
  ({
    endpoint: ENV.R2_ENDPOINT,
    region: 'auto',
    forcePathStyle: true,
    credentials: { accessKeyId: accessKeyId ?? '', secretAccessKey: secretAccessKey ?? '' },
    requestChecksumCalculation: 'WHEN_REQUIRED',
    responseChecksumValidation: 'WHEN_REQUIRED',
  }) as const

export default buildConfig({
  admin: {
    user: Users.slug,
    importMap: { baseDir: path.resolve(dirname) },
    components: { beforeDashboard: ['/modules/archive/ui/dashboard#ArchiveDashboard'] },
    dashboard: {
      widgets: [],
      defaultLayout: [
        {
          widgetSlug: 'collection-query',
          width: 'medium',
          data: {
            title: 'Entries Needing Review',
            relatedCollection: 'entries',
            where: { needsReview: { equals: true } },
            sortField: 'updatedAt',
            sortDirection: 'desc',
            limit: 5,
          },
        },
        {
          widgetSlug: 'collection-query',
          width: 'medium',
          data: {
            title: 'Proposed Life Events',
            relatedCollection: 'life-events',
            where: { status: { equals: 'proposed' } },
            sortField: 'updatedAt',
            sortDirection: 'desc',
            limit: 5,
          },
        },
        {
          widgetSlug: 'collection-query',
          width: 'medium',
          data: {
            title: 'Incubating Creative Seeds',
            relatedCollection: 'creative-seeds',
            where: { status: { equals: 'incubating' } },
            sortField: 'updatedAt',
            sortDirection: 'desc',
            limit: 5,
          },
        },
        { widgetSlug: 'collections', width: 'full' },
      ],
    },
  },
  serverURL: ENV.SERVER_URL ?? '',
  collections,
  globals: archiveGlobals,
  endpoints: [captureEndpoint, ...providerEndpoints],
  queryPresets: { access: privateAccess, constraints: {} },
  editor: lexicalEditor(),
  secret: ENV.PAYLOAD_SECRET,
  typescript: { outputFile: path.resolve(dirname, 'payload-types.ts') },
  db: postgresAdapter({
    extensions: ['vector', 'pg_trgm'],
    pool: { connectionString: ENV.DATABASE_URL },
    migrationDir: path.resolve(dirname, 'migrations'),
    prodMigrations: migrations,
    push: ENV.NODE_ENV === 'development',
    afterSchemaInit: [addClaimSearchIndexes],
  }),
  localization,
  email:
    ENV.EMAIL_PROVIDER === 'resend'
      ? resendAdapter({
          apiKey: ENV.RESEND_API_KEY ?? '',
          defaultFromAddress: ENV.EMAIL_FROM_ADDRESS ?? '',
          defaultFromName: ENV.EMAIL_FROM_NAME,
        })
      : undefined,
  plugins: [
    mcpPlugin(
      mcpConfig({
        collections,
        globals: archiveGlobals,
        allowed: archiveMcpTools,
        prompts: archivePrompts,
        tools: archiveSynthesisTools({
          apiKey: ENV.VOYAGE_API_KEY,
          baseUrl: ENV.VOYAGE_BASE_URL,
        }),
      }),
    ),
  ],
  upload: {
    limits: { fileSize: 20 * 1024 * 1024 },
    transformers: [
      {
        ...imageTransformer,
        canTransform: (args) =>
          args.collectionSlug === PrivateMedia.slug ? false : (canTransform?.(args) ?? true),
      },
    ],
  },
  storage: [
    s3Storage({
      enabled: r2Enabled,
      bucket: ENV.R2_MEDIA_BUCKET ?? '',
      clientCacheKey: 'r2-media',
      clientUploads: false,
      collections: {
        media: {
          disablePayloadAccessControl: true,
          generateFileURL: ({ filename, prefix }) =>
            `${ENV.R2_MEDIA_PUBLIC_URL ?? ''}/${prefix ? `${prefix}/` : ''}${encodeURIComponent(filename)}`,
        },
      },
      config: r2Client(ENV.R2_MEDIA_ACCESS_KEY_ID, ENV.R2_MEDIA_SECRET_ACCESS_KEY),
    }),
    s3Storage({
      enabled: r2Enabled,
      bucket: ENV.R2_PRIVATE_BUCKET ?? '',
      clientCacheKey: 'r2-private',
      clientUploads: false,
      collections: { 'private-media': true },
      config: r2Client(ENV.R2_PRIVATE_ACCESS_KEY_ID, ENV.R2_PRIVATE_SECRET_ACCESS_KEY),
    }),
  ],
})
