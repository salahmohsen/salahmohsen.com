---
status: complete
priority: p1
issue_id: '002'
tags: [baseline, payload, cloudflare]
dependencies: []
---

# Repair the v3 baseline

## Playbook steps

1. Reproduce it yourself on the matching surface via the control skill (Non-negotiables), even when a debug or instrumentation protocol says to ask the user to reproduce. Ask the user only with a stated, specific reason the control surface cannot reach the target, and only after driving it as far as it goes. If it won't reproduce directly, synthesize the trigger, tighten conditions, or instrument until it fires.
2. Binary-search the cause. Form the candidate hypotheses, then rule them out until one survives. Seed them with `how` over the affected subsystem and the **why** skill for regression history. Each pass, take the split that cuts the most remaining problem space, get runtime evidence, eliminate. When program state is unclear, add instrumentation or logging and read it as the code runs. Don't guess. Drive a long or stubborn hunt with Cursor's `/loop` command. Confirm the surviving _mechanism_ with runtime evidence before the step-3 architect/interrogate fan-out.
3. Plan the fix. If it crosses a function boundary, `architect` first. Delegate implementation to a subagent using your configured bug-fix model (default `grok-4.7-xhigh-fast`) with a specific scope.
4. Verify on the same surface. The original repro now passes. "Inconclusive" or wrong-surface is not a pass. Flag it. Unit tests show branch behavior, not bug absence.
5. Stage the commits so the failing repro lands before the fix in git history. See the **tdd** skill for the failing-test-first cadence when the bug has a cheap local test path. Skip it when the test would be expensive, integration-heavy, or unclear.
6. Run **Opening a PR**.

Workflow adaptations: use compiler, build, and local HTTP surfaces for configuration failures. Work sequentially in the main thread per the user's AGENTS mapping. Skip commits and PR creation because the user requested a local fix and planning discussion.

## Problem Statement

The starter mixes Payload v4 generated configuration and routes with installed v3 packages. OpenNext's installed peer range excludes the pinned Next.js version.

## Findings

Baseline errors were recorded in 04-cilas-and-cloudflare.md. Reproduce them before changing code. Keep package declarations, imports, generated routes, and runtime configuration consistent with v3.

## Proposed Solutions

Keep Payload 3.82.1 and repair its configuration. Update Next.js and its ESLint configuration to a compatible patch. Avoid an unrelated Payload major upgrade.

## Recommended Action

Make the smallest compatible fix, verify it without touching production data, and document collection recommendations separately.

## Acceptance Criteria

- [x] Original compiler failures are resolved.
- [x] Next.js satisfies the installed OpenNext peer range.
- [x] Production Next.js and OpenNext builds are checked.
- [x] Local runtime checks are attempted against isolated bindings.
- [x] Collection proposal is documented, without implementing new collections.
- [x] Final diff excludes unrelated changes and secrets.

## Work Log

### 2026-11-04

User authorized the baseline repair as an exception to the earlier planning-only scope. New collections remain a discussion. Throughput checkpoint: one baseline repair followed by verification, then a collection proposal. No fan-out because the changes share configuration and lockfile state.

Reproduced all five original TypeScript errors. Compared the installed v3 declarations and the v3 starter template. Repaired storage registration, layout exports, stylesheet declaration, build command, and dependency compatibility. Kept Next.js's generated TypeScript updates.

A first build overlapped package installation and failed while package links changed. Reran after installation settled. A later build exposed local SQLite contention during parallel page-data collection. Routed build-time configuration through disposable nonremote bindings and reproduced a passing production build. The full OpenNext build then produced worker.js successfully.

The existing API suite initially failed before test execution because Wrangler's esbuild dependency ran in jsdom. Changed the server suite to Node and observed one test pass against local D1.

Type checking passes. Targeted lint has zero errors and the existing logger any warning. Verified Next.js and Wrangler satisfy installed OpenNext peer ranges. Checked the real local Worker homepage, login page, authentication, and R2 upload/download/delete. Removed the disposable user and file, then stopped the local Worker. No new content collections, commits, pushes, deployments, or production data changes.

Wrote the collection proposal and the detailed verification record. Reviewed the diff and local documentation links. Delegated comment review was skipped per the user's sequential tool mapping. The only new application comment explains the reproduced shared-SQLite build failure.
