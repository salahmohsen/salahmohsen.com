import type { MCPPluginConfig } from '@payloadcms/plugin-mcp'
import type { CollectionConfig } from 'payload'

import { Agents } from './Agents'

const deniedTools = {
  count: false,
  countVersions: false,
  create: false,
  delete: false,
  duplicate: false,
  find: false,
  findDistinct: false,
  findVersionByID: false,
  findVersions: false,
  getCollectionSchema: false,
  getUploadInstructions: false,
  restoreVersion: false,
  update: false,
} as const

/** MCP plugin config that serves only API-key `agents` and exposes no collection tool until one is allowed here. */
export const mcpConfig = (collections: readonly Pick<CollectionConfig, 'slug'>[]) =>
  ({
    oauth: false,
    access: ({ req }) => req.user?.collection === Agents.slug,
    collections: Object.fromEntries(collections.map(({ slug }) => [slug, { tools: deniedTools }])),
  }) satisfies MCPPluginConfig
