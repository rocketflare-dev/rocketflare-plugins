---
version: unreleased
previous: 3.15.0
date: null
breaking: true
migrations: []
areas: [plugins]
touches_surfaces: []
requires_surfaces: []
manual: true
---

## What changed

m365 is a plugin package on `@rocketflare/kit-sdk` for kit 1.x: `packages/plugin-m365/`
(`@rocketflare/plugin-m365`), with no scaffold. 3.x stays the tree plugin for kit 0.48 to 0.52.

- It needs `connectors` 4.0.0, the package, and depends on it by name
  (`"@rocketflare/plugin-connectors": "workspace:*"`): the provider contract, its errors and the
  typed `connectorExtensions` come from `connectors`' provider entry,
  `@rocketflare/plugin-connectors/server`, not from `@/plugins/connectors`.
- `m365Server` (`./server`) contributes `m365Provider` as before; the barrel imports it from the
  package.
- The provider, its Graph calls, the consent flow and the secrets are unchanged. No tables: no
  migration.
- `plugin.json` names the kit releases the plugin supports as `"kit": ">=1.0.0 <2"` in place
  of `minKit`, as kit 1.0 reads it.

## How to apply

- Upgrade with `connectors` 4.0.0, which this release requires: on kit 1.x, `pnpm plugin remove
  m365`, `pnpm plugin remove connectors`, then add `connectors` 4.0.0 and this release, in that
  order (`connectors`' 4.0.0 note has the commands). `M365_CLIENT_ID` and `M365_CLIENT_SECRET` stay
  as they are.
- Code of your own that imported from `@/plugins/m365` imports `m365Server` from
  `@rocketflare/plugin-m365/server`.

## Conflicts to expect

None: m365 has no scaffold.

## Verify

- `TEST_KIT_PACKAGES=plugin-m365 pnpm test api packages/plugin-m365` and `… pnpm test config
  packages/plugin-m365` pass.
- `pnpm plugin check` exits 0, and Settings → Connections offers Microsoft 365.
