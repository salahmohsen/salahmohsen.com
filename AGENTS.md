<!-- BEGIN:nextjs-agent-rules -->

## This is NOT the Next.js you know

This version has breaking changes — APIs, conventions, and file structure may all differ from your training data. Read the relevant guide in `node_modules/next/dist/docs/` (resolved from this file's directory; in monorepos the `next` package may not be visible from the repo root) before writing any code. Heed deprecation notices.

This block is written and re-added by `next dev` — verify at `node_modules/next/dist/server/lib/generate-agent-files.js`. Removing it from a diff only re-creates the uncommitted change; committing it with your work keeps the tree clean.

<!-- END:nextjs-agent-rules -->

## Architecture rules (untangle-codebase)

Goal: a typical change lands in one place. Before adding or moving code, ask one question: **should these pieces change together?** Pieces that change together live together; pieces that change for different reasons are not tied; everything depends on what changes less.

### Hidden links (make co-change visible)

- **One source of truth.** Never copy logic, values, lists or constants. If two places must agree, one derives from the other (slugs, roles, field options, routes, copy).
- **Organize by feature, not layer.** A feature's UI, queries, types and tests sit in one folder. Do not split one feature across `components/`, `lib/`, `types/`.
- **No implicit coupling.** No module may read a global, env var, or file written by another module without going through an explicit, typed import. Env access goes through one validated config module.
- **No call-order conventions.** If callers must "remember to" call X before Y, or call `track()`/`revalidate()` by hand, fold it into the function so it cannot be forgotten.

### Needless links (keep things independent)

- **Encapsulate.** Each folder exposes a small public entry (`index.ts`); import only from it, never from a feature's internals.
- **Dependency direction.** Stable code (domain types, pure logic) must not import volatile code (UI, Payload config, framework, third-party SDKs). Arrows point toward what changes less: `app/` -> feature UI -> feature logic -> domain. Wrap third-party services (email, analytics, storage) behind an interface the domain owns.
- **No caller vocabulary in general code.** A shared function/component must not take a parameter that only one caller understands. Push the special case to that caller.
- **Deep modules.** Small interface, meaningful behavior. If the interface changes whenever the internals do, it is shallow: merge or redesign.
- **Payload collections, globals, blocks and fields are the data layer.** Business rules live in feature logic called from hooks, not inline in hook bodies. `app/` routes stay thin: parse input, call feature logic, render.

### Surplus (do not add)

- No pass-through wrappers that only forward to what they wrap.
- No config, options, or extension points for things that do not vary today.
- No dead code, unused exports, or commented-out blocks. Delete them.

### Special cases are design smells

An `if` for one value, a parameter for one caller, a swallowed exception, a retry/sleep, or a skipped test means a requirement was missed. Before adding one, ask what the system should be so the case is not special. Fix the model, not the symptom. If one is truly needed, keep it and say why.

### Comments

- Delete comments that restate the code (including "why" phrased restatements).
- Keep comments about things outside the code (external API quirks, platform limits).
- A comment explaining a workaround means the design is wrong; fix the cause instead.

### Tests

- Test behavior through the public interface, not internals. A test must fail on a real regression.
- No tests that mirror the implementation or that cannot fail.
- Test a shared rule once where it lives, not once per caller.

### Before finishing a change

- A reasonable change should touch one feature folder. If it touches many, find the hidden link and fix it.
- Check imports: nothing stable imports something more volatile.
- Search for the same logic elsewhere before adding new logic.

## UI: Arc (uiarc.dev) is the main component library

- Before writing any UI, load the `arc` skill (`.claude/skills/arc/`; rules in `INSTRUCTIONS.md`, review loop in `checklist.md`).
- Find components with the Arc MCP (`.mcp.json`, server `arc`: `search_components`, `get_component`, `get_install_command`). Fallback: `https://uiarc.dev/llms.txt`. Read an item's docs before using it; use only documented props.
- Use an existing Arc component or block from `@/components/arc/*` before building custom UI. Wrap or compose them; do not fork internals.
- Missing free item: `npx shadcn@latest add @uiarc/<name>`. Pro items are not installed; never reconstruct them.
- Style with Arc CSS-variable tokens and CSS modules, not raw colors. Motion presets come from `@/components/arc/lib/motion-tokens`.
- Run the skill's `checklist.md` before finishing UI work.
