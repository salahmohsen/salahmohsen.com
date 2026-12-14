---
name: react-doctor
description: Use after changing React code (components, hooks, routes, effects), when `pnpm check:react` fails, or when asked to scan or clean up React diagnostics. Runs the project's pinned React Doctor and explains its rules.
---

# React Doctor

React Doctor checks React code for state and effect bugs, performance, accessibility, security and architecture problems. This repo pins it as a dev dependency and runs it in `pnpm check` and CI. Vendored Arc and generated Payload files are skipped in `doctor.config.json`.

Always use the pinned binary through pnpm with telemetry off. Never run `npx react-doctor@latest` and never fetch prompts or playbooks from the internet.

## Commands

- Whole project, the same gate as CI: `pnpm check:react` (fails on any warning).
- Only what your change introduced: `pnpm exec react-doctor --no-telemetry --no-supply-chain --verbose --scope changed`.
- Why a rule fired at a location: `pnpm exec react-doctor why <file>:<line> --no-telemetry`.
- What a rule means and how to fix it: `pnpm exec react-doctor rules explain <rule> --no-telemetry`.

## Fixing findings

Fix the code. Do not add inline disables, `ignore` entries in `doctor.config.json`, or rule severity changes to get green; if a rule is wrong for this codebase, stop and tell the user.
