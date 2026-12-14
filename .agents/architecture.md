# Architecture

This app grows one area of life at a time: portfolio, notes, journal, jobs, and more. Each area is a **module**. Three checks enforce the layout below:

- `structure(file-location)` (lint) fails a file outside these homes.
- `boundaries(dependencies)` (lint) fails an import that points the wrong way.
- TanStack Start import protection fails the build when browser code reaches server-only code.

Start a new module with `pnpm new:module <name>` (see `.agents/skills/new-module/SKILL.md`).

## Where code lives

```
src/
  app/                  TanStack Start routes. Thin: wire a URL to a module's loader and page.
  modules/<name>/       One area of the system, e.g. portfolio, notes.
    index.ts            Public, browser-safe API: pages and server-function stubs.
    ui/                 Pages and components.
    model/              Types, constants and pure logic. Imports nothing else from the module.
    server/             Server code. `*.functions.ts` holds createServerFn RPCs, the only server files ui may import.
    collections/        Payload collections. `collections/index.ts` exports `collections`, read only by payload.config.ts.
  core/<segment>/       What every module relies on: Users, Media, Folders, Tags, access policies, the site shell.
                        Segments: collections, server, ui, model.
  shared/<segment>/     Domain-free helpers and the theme CSS. Segments: lib, config, ui.
  components/arc/       The Arc design system (vendored; see AGENTS.md "Design system").
  components/sdk/       Our ui-sdk wrappers, styled like Arc. First-party code under the strict rules.
  lib/                  Arc's helpers (fixed file list; add new helpers to shared/lib).
  migrations/           Payload migrations (`pnpm db:migrate:create`).
  payload.config.ts     Spreads core's and every module's `collections`.
```

`payload-types.ts`, `routeTree.gen.ts`, `app/_payload/importMap.js` and `env.d.ts` are generated. Never edit them.

## Import rules

Layers: **app → modules → core → shared → lib**, with `arc` and `sdk` as the design system.

| From                       | May import                                                                       |
| -------------------------- | -------------------------------------------------------------------------------- |
| `app/`                     | `app`, a module's `index.ts`, `core`, `shared`, design system, `@payload-config` |
| `modules/<a>/index.ts`     | its own `ui`, `model` and `server/*.functions.ts`                                |
| `modules/<a>/ui/`          | its own `ui`, `model` and `server/*.functions.ts`, plus the common set           |
| `modules/<a>/model/`       | its own `model`, `shared`                                                        |
| `modules/<a>/collections/` | its own `collections` and `model`, plus the common set                           |
| `modules/<a>/server/`      | its own `server`, `collections` and `model`, the common set, `@payload-config`   |
| `core/`                    | `core`, `shared`, design system, `@/payload-types`, `@payload-config`            |
| `shared/`                  | `shared`, `lib`                                                                  |
| `components/sdk/`          | `sdk`, `arc`, `lib`                                                              |
| `components/arc/`          | `arc`, `lib` (its tests may load `shared/ui/theme/*.css`)                        |
| `payload.config.ts`        | `core/collections/index.ts`, each module's `collections/index.ts`                |

The common set: another module's `index.ts` (`@/modules/<b>`), `core`, `shared`, the design system (`arc`, `sdk`, `lib`) and `@/payload-types`.

When two modules need the same thing, choose by meaning:

- It belongs to one of them: the owner exports it from its `index.ts`.
- Every module needs it and it's about the app (auth, media, the shell): move it to `core/`.
- It knows nothing about any domain (a date helper, a slug function): move it to `shared/`.

## Payload collections

A collection lives in the module that owns its data. Every collection names an access policy from `src/core/server/access.ts` and an `admin.group`; `test/int/collections.int.test.ts` fails without them.

```ts
// src/modules/notes/collections/Notes.ts
import type { CollectionConfig } from 'payload'

import { privateAccess } from '@/core/server/access'

export const Notes = {
  slug: 'notes' as const,
  access: privateAccess,
  admin: { group: 'Notes', useAsTitle: 'title' },
  fields: [{ name: 'title', type: 'text', required: true }],
} satisfies CollectionConfig
```

```ts
// src/modules/notes/collections/index.ts
import { Notes } from './Notes'

export const collections = [Notes]
```

```ts
// src/payload.config.ts
import { collections as notesCollections } from './modules/notes/collections'
// ...
collections: [...coreCollections, ...notesCollections],
```

Only `pnpm dev` pushes schema changes; tests, CI and production use migrations: create a migration with `pnpm db:migrate:create` and apply it with `pnpm db:migrate`. Custom admin components use a path from `src/`: `'/modules/notes/ui/note-cell#NoteCell'`. Run `pnpm generate:importmap` after adding one. Load the Payload skill (`pnpm exec intent load payload#payload`) before writing collections, hooks or access control.

## Server code

Pages get data through server functions:

```ts
// src/modules/notes/server/notes.functions.ts
import { createServerFn } from '@tanstack/react-start'

export const getNotes = createServerFn({ method: 'GET' }).handler(async () => {
  const [{ getPayload }, { default: config }, { getRequestHeaders }, { Notes }] = await Promise.all(
    [
      import('payload'),
      import('@payload-config'),
      import('@tanstack/react-start/server'),
      import('../collections/Notes'),
    ],
  )
  const payload = await getPayload({ config })
  const { user } = await payload.auth({ headers: getRequestHeaders() })
  return (await payload.find({ collection: Notes.slug, user, overrideAccess: false, limit: 50 }))
    .docs
})
```

`index.ts` re-exports `getNotes`; the build turns it into an RPC stub in the browser. Server-only modules are imported inside the handler, and queries pass the signed-in `user` with `overrideAccess: false` so collection access rules apply. Every other server file is reachable only from `server/` and `collections/`.

## Environment

`.env.schema` declares every variable (varlock). `payload.config.ts` loads it with `import 'varlock/auto-load'` and reads typed values from `ENV` (`import { ENV } from 'varlock/env'`). Add a variable to the schema before using it.

## Routes

A route file only wires a URL to a module:

```tsx
// src/app/_frontend/notes.tsx
import { createFileRoute } from '@tanstack/react-router'

import { getNotes, NotesPage } from '@/modules/notes'

export const Route = createFileRoute('/_frontend/notes')({
  loader: () => getNotes(),
  component: NotesPage,
})
```
