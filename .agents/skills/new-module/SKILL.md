---
name: new-module
description: Add a new area to the system (notes, journal, jobs, finance, ...) as a module in src/modules/<name>/ with its Payload collections, server code, UI and routes. Use when the user asks for a new feature area, section, app or collection that does not belong to an existing module.
---

# Add a module

## 1. Decide it is a new module

Read [architecture.md](../../architecture.md). List `src/modules/`. If an existing module owns this data or screen, extend that module instead. A module is one area of the user's life or work, not a technical layer.

Name it in lowercase kebab case after the domain (`reading-list`, not `books-ui`).

## 2. Generate it

```sh
pnpm new:module <name>
```

This writes the module and wires it in:

```
src/modules/<name>/
  index.ts                     public, browser-safe API: the page and the server-function stub
  collections/<Name>.ts        the Payload collection, private by default
  collections/index.ts         `collections`, spread into src/payload.config.ts
  server/<name>.functions.ts   createServerFn that reads the collection with access applied
  ui/<name>-page.tsx           the page
src/app/_frontend/<name>.tsx   the route
```

It also runs `pnpm generate:types`. Then run `pnpm build` (or keep `pnpm dev` running) so `src/routeTree.gen.ts` picks up the route.

## 3. Make it yours

Load the Payload skill (`pnpm exec intent load payload#payload`) before changing collections, and the TanStack Start skill (`pnpm exec intent load @tanstack/react-start#react-start`) before changing server functions or routes.

- Fields: edit `collections/<Name>.ts`. Pick `publicReadAccess` when anonymous visitors should see the data; keep `privateAccess` otherwise. Server functions query with `overrideAccess: false` so these rules apply.
- Constants, types and pure logic go in `model/`. Server-only helpers go in `server/` without the `.functions` suffix.
- UI: Arc components first (AGENTS.md "Design system").
- Schema: `pnpm db:migrate:create` writes a migration in `src/migrations/`; production applies it with `pnpm db:migrate`.
- Other modules use it only through `@/modules/<name>`.

## 4. Verify

Run `pnpm lint:file` on each file as you go, then `pnpm check` and `pnpm test:int`. Add tests beside the code they cover (see AGENTS.md "Code Structure") and run them. Report the module's public API, its collections and routes, and the check results.
