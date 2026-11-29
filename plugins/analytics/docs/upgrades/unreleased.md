---
version: unreleased
previous: 3.16.1
date: null
breaking: false
migrations: []
areas: [ui, docs]
touches_surfaces: []
requires_surfaces: []
manual: false
---

## What changed

- The manifest declares its dev wiring in a `dev` block instead of `coreEdits`, which kit 0.50.0 refuses: `dev.aliases` points `@nivo/heatmap` at `ui/lib/nivo-heatmap.tsx`, and `/cubejs-api` needs no entry because the kit proxies every `apiPrefixes` entry in dev. `coreEdits` is gone from both manifests.
- `minKit` is 0.50.0, the first kit that reads the `dev` block. On an older kit the alias would be missing and the build would fail on `@nivo/heatmap`.
- The README, the plugin's `CLAUDE.md` files and the `analytics` skill no longer tell the host to edit `apps/web/vite.config.ts`, and no longer mention a `recharts` entry in `dedupe`, which the build does not need.

## How to apply

- Upgrade the kit to 0.50.0 or later first (`pnpm kit:upgrade --to 0.50.0 --apply`).
- Run `pnpm plugin upgrade analytics --apply`. It takes the new manifest and removes the two lines 3.16.1 and earlier wrote into `apps/web/vite.config.ts` (`'/cubejs-api': proxyTo(),` and the `'@nivo/heatmap'` alias).
- If you added `'recharts'` to `resolve.dedupe` by hand, you may keep it or remove it.

## Conflicts to expect

- `apps/web/vite.config.ts` → the plugin's proxy and alias lines are removed → keep the kit's `...viteDevProxy(...)` and `...devAliases(...)` spreads.

## Verify

- `pnpm plugin check` reports no `analytics:manifest:coreEdits` finding.
- `grep -c "cubejs-api\|nivo" apps/web/vite.config.ts` prints 0.
- `pnpm build` passes, and `pnpm dev` answers `/cubejs-api/v1/meta` on the UI port with JSON, not the app's HTML.
