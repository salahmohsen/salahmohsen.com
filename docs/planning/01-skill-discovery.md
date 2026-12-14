# Skills for portfolio research

Research date: 2026-11-04. Skill discovery preceded the website research. No skills were installed.

## Selection

Use the skills already available locally for design, copy, accessibility, motion, and documentation. Use the official Payload skill in the CILAS checkout as a CMS reference. Verify framework and hosting claims against versioned source and current official documentation.

Popularity is a screening signal, not evidence that a skill is correct or safe. Install counts below are rounded snapshots from skills.sh. GitHub stars were checked independently through `https://api.github.com/repos/{owner}/{repo}`.

| Skill and source                                                                                              | Observed installs   | Repository stars | Role in this project                                                                                                             |
| ------------------------------------------------------------------------------------------------------------- | ------------------- | ---------------- | -------------------------------------------------------------------------------------------------------------------------------- |
| [frontend-design, Anthropic](https://skills.sh/anthropics/skills/frontend-design)                             | 1.1M                | 187,273          | Develop a personal visual direction rather than assemble a generic component demo. A local frontend-design variant is available. |
| [web-design-guidelines, Vercel](https://skills.sh/vercel-labs/agent-skills/web-design-guidelines)             | 822.9K              | 33,511           | Useful later for UI review. Local accessibility skills cover the planning stage.                                                 |
| [vercel-react-best-practices, Vercel](https://skills.sh/vercel-labs/agent-skills/vercel-react-best-practices) | 869.3K              | 33,511           | Guide server rendering and the scope of interactive client components during implementation. Already available.                  |
| [copywriting, Corey Haines](https://skills.sh/coreyhaines31/marketingskills/copywriting)                      | 245.2K              | 58,434           | Translate engineering work into a credible freelance offer. Already available and read for this research.                        |
| [emil-design-eng, Emil Kowalski](https://skills.sh/emilkowalski/skills/emil-design-eng)                       | 416.1K              | 53,400           | Optional addition for later interaction critique. Not needed to begin research because local motion skills exist.                |
| [payload, Payload maintainers](https://skills.sh/payloadcms/payload/payload)                                  | 2.7K in CLI results | 45,658           | The strongest CMS-specific source. The CILAS copy was read. Its examples still need comparison with the installed v3 packages.   |

Optional installation commands, not executed:

```sh
npx skills add anthropics/skills@frontend-design
npx skills add vercel-labs/agent-skills@web-design-guidelines
npx skills add vercel-labs/agent-skills@vercel-react-best-practices
npx skills add coreyhaines31/marketingskills@copywriting
npx skills add emilkowalski/skills@emil-design-eng
npx skills add payloadcms/payload@payload
```

Do not duplicate existing skills just to match this list.

## Search process

Checked the [skills.sh leaderboard](https://skills.sh/) first. Then ran these searches:

```sh
npx skills find 'portfolio conversion'
npx skills find 'payload cloudflare'
npx skills find 'animation accessibility'
npx skills find 'copywriting'
npx skills find 'payload'
```

The exact portfolio-builder match had 16 installs. The Payload-to-Cloudflare match had 8 installs, and its repository had 12 stars. These are weak foundations for architectural recommendations. They were not selected.

The Awwwards-specific search result, `juliobsz/skills@awwwards`, had about 1.7K installs and its repository had 1,121 stars. Its skills.sh page could not be fetched, so its contents were not verified. Keep it as a candidate, not an adopted research authority.

## Skills applied

- `pstack:poteto-mode`, using the package explicitly supplied by the user at `/Users/salah/.cursor/plugins/local/pstack/skills/poteto-mode/SKILL.md`.
- `find-skills`, for discovery and quality screening.
- `how`, for architecture investigation. The user's AGENTS mapping requires sequential work in the main thread, so no research subagents were started.
- `frontend-design`, for personal identity and restraint around the main signature interaction.
- `copywriting`, for client positioning and honest proof. Numerical conversion claims inside the skill were not adopted as research evidence.
- `better-accessibility` and `transitions-dev`, for planning references around controls, motion, and fallback behavior.
- Payload's local CILAS skill, for CMS patterns.
- Poteto's `technical-writing` and `unslop`, for research documents.

Two read Poteto principles directly shaped recommendations. **Experience First** puts project understanding and contact ahead of decorative motion. **Prove It Works** requires real Worker, device, and inquiry-flow checks before readiness claims.

## Documentation research

Used Context7 library resolution before documentation requests for Payload, OpenNext, Cloudflare, and Next.js. Broad results can follow a repository's main branch, which currently includes v4 work. The installed v3 package types take priority for v3 implementation.

Context7's Arc UI result was `/arclight-digital/arc-ui`, a different Lit-based library. It was rejected. Arc research used the requested `uiarc.dev` website and its own documentation instead.
