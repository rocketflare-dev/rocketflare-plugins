-- connectors 5.0.0: the connection moves to the kit (`kit:integrations`), in place.
--
-- A DATA fragment, not DDL: the host generated the DDL from the 5.0.0 schema (`pnpm db:generate
-- --name plugin-connectors-5.0.0`). Paste this into `pnpm db:generate --custom --name
-- plugin-connectors-integrations`, AFTER that migration, then `pnpm db:migrate`.
--
-- It copies what 4.x kept in `connectors_installations` and `connectors_connections` into the kit's
-- tables, points the sync's own rows (cursors, directory, events) at the kit connection, and empties
-- the legacy tables. Nobody reconnects: the sealed values are copied AS THEY ARE (the keyring opens
-- an unprefixed value as "version 0", under the current or the previous key, and its nightly
-- rotation re-seals it). No `grant` is stored: the kit mints the next app-only token from the
-- installation (its app, the integration's scope, the tenant the consent bound).
--
-- IDEMPOTENT: every INSERT skips what exists, every UPDATE touches only rows not yet re-pointed,
-- every DELETE removes only what was copied. A second run changes nothing. The legacy tables stay
-- for one release (expand, then contract); the next major version drops them.
--
-- The kit connection of an installation REUSES the id of its 4.x organisation connection
-- (`subject = '*'`), so a cursor of the organisation is already pointed at the right id; a mailbox's
-- cursors and events move to that same connection and keep the mailbox as their `subject`.

-- 1. Installations: the organisation's turn-on, app mode, own app, vendor tenant id, settings.
INSERT INTO integration_installations (
  tenant_id, integration_id, enabled, app_mode, own_app_client_id, own_app_secret_enc,
  external_tenant_id, policy, settings, updated_by_user_id, created_at, updated_at
)
SELECT
  i.tenant_id,
  i.provider,
  i.status <> 'pending',
  CASE i.app_mode WHEN 'byo' THEN 'own_app' ELSE 'operator' END,
  i.byo_client_id,
  i.byo_secret_enc,
  i.external_tenant_id,
  '{"allowUserConnections": false, "extraScopes": [], "mcpServers": "off"}'::jsonb,
  i.settings,
  i.installed_by_user_id,
  i.created_at,
  i.updated_at
FROM connectors_installations i
ON CONFLICT DO NOTHING;
--> statement-breakpoint

-- 2. Connections: one per installation that had its organisation connection, under the same id.
INSERT INTO integration_connections (
  id, tenant_id, installation_id, integration_id, owner_type, owner_user_id, slot, label,
  external_account_id, state, scopes, last_problem, created_by_user_id, created_at, updated_at
)
SELECT
  c.id,
  c.tenant_id,
  k.id,
  i.provider,
  'org',
  NULL,
  'default',
  COALESCE(NULLIF(i.display_name, ''), i.provider),
  i.external_tenant_id,
  CASE WHEN i.status = 'error' THEN 'error' ELSE 'healthy' END,
  c.scopes,
  CASE WHEN i.status = 'error' THEN jsonb_build_object(
    'code', 'migrated_error',
    'message', COALESCE(NULLIF(i.last_error, ''), 'The last sync was refused. Reconnect it in Settings → Integrations.'),
    'at', to_jsonb(COALESCE(i.last_error_at, now()))
  ) END,
  i.installed_by_user_id,
  c.created_at,
  c.updated_at
FROM connectors_connections c
JOIN connectors_installations i ON i.id = c.installation_id AND i.tenant_id = c.tenant_id
JOIN integration_installations k ON k.tenant_id = i.tenant_id AND k.integration_id = i.provider
WHERE c.owner_type = 'tenant'
  AND c.subject = '*'
  AND NOT EXISTS (
    SELECT 1 FROM integration_connections x
    WHERE x.tenant_id = c.tenant_id AND x.installation_id = k.id
      AND x.owner_type = 'org' AND x.slot = 'default'
  )
ON CONFLICT DO NOTHING;
--> statement-breakpoint

-- 3. Credentials: the cached app-only token, sealed value copied as it is (keyring version 0).
INSERT INTO integration_credentials (tenant_id, connection_id, name, value_enc, kid, expires_at)
SELECT c.tenant_id, c.id, 'access', c.access_token_enc, NULL, c.access_token_expires_at
FROM connectors_connections c
JOIN integration_connections k ON k.id = c.id AND k.tenant_id = c.tenant_id
WHERE c.owner_type = 'tenant'
  AND c.subject = '*'
  AND c.access_token_enc IS NOT NULL
ON CONFLICT DO NOTHING;
--> statement-breakpoint

-- 4. The sync's own rows move to the kit connection. Cursors and events first: a mailbox's go to its
--    installation's organisation connection and keep the mailbox as subject and directory user.
UPDATE connectors_sync_cursors cur
SET integration_connection_id = org.id,
    subject = lc.subject,
    directory_user_id = lc.directory_user_id,
    connection_id = NULL
FROM connectors_connections lc
JOIN connectors_connections org
  ON org.installation_id = lc.installation_id AND org.tenant_id = lc.tenant_id
 AND org.owner_type = 'tenant' AND org.subject = '*'
WHERE cur.connection_id = lc.id
  AND cur.tenant_id = lc.tenant_id
  AND cur.integration_connection_id IS NULL
  AND EXISTS (SELECT 1 FROM integration_connections k WHERE k.id = org.id AND k.tenant_id = org.tenant_id);
--> statement-breakpoint

UPDATE connectors_calendar_events ev
SET integration_connection_id = org.id,
    subject = lc.subject,
    directory_user_id = lc.directory_user_id,
    connection_id = NULL
FROM connectors_connections lc
JOIN connectors_connections org
  ON org.installation_id = lc.installation_id AND org.tenant_id = lc.tenant_id
 AND org.owner_type = 'tenant' AND org.subject = '*'
WHERE ev.connection_id = lc.id
  AND ev.tenant_id = lc.tenant_id
  AND ev.integration_connection_id IS NULL
  AND EXISTS (SELECT 1 FROM integration_connections k WHERE k.id = org.id AND k.tenant_id = org.tenant_id);
--> statement-breakpoint

UPDATE connectors_directory_users d
SET integration_connection_id = org.id
FROM connectors_connections org
WHERE d.installation_id = org.installation_id
  AND d.tenant_id = org.tenant_id
  AND org.owner_type = 'tenant' AND org.subject = '*'
  AND d.integration_connection_id IS NULL
  AND EXISTS (SELECT 1 FROM integration_connections k WHERE k.id = org.id AND k.tenant_id = org.tenant_id);
--> statement-breakpoint

UPDATE connectors_directory_groups d
SET integration_connection_id = org.id
FROM connectors_connections org
WHERE d.installation_id = org.installation_id
  AND d.tenant_id = org.tenant_id
  AND org.owner_type = 'tenant' AND org.subject = '*'
  AND d.integration_connection_id IS NULL
  AND EXISTS (SELECT 1 FROM integration_connections k WHERE k.id = org.id AND k.tenant_id = org.tenant_id);
--> statement-breakpoint

UPDATE connectors_group_members d
SET integration_connection_id = org.id
FROM connectors_connections org
WHERE d.installation_id = org.installation_id
  AND d.tenant_id = org.tenant_id
  AND org.owner_type = 'tenant' AND org.subject = '*'
  AND d.integration_connection_id IS NULL
  AND EXISTS (SELECT 1 FROM integration_connections k WHERE k.id = org.id AND k.tenant_id = org.tenant_id);
--> statement-breakpoint

-- 5. Empty the legacy tables, only what was copied: a connection whose installation's organisation
--    connection now exists in the kit (its mailbox connections go with it, their cursors and events
--    already moved), then the installations that have a kit installation and nothing left under them.
DELETE FROM connectors_connections lc
WHERE EXISTS (
  SELECT 1
  FROM connectors_connections org
  JOIN integration_connections k ON k.id = org.id AND k.tenant_id = org.tenant_id
  WHERE org.installation_id = lc.installation_id AND org.tenant_id = lc.tenant_id
    AND org.owner_type = 'tenant' AND org.subject = '*'
);
--> statement-breakpoint

DELETE FROM connectors_installations i
WHERE EXISTS (
  SELECT 1 FROM integration_installations k
  WHERE k.tenant_id = i.tenant_id AND k.integration_id = i.provider
)
AND NOT EXISTS (SELECT 1 FROM connectors_connections c WHERE c.installation_id = i.id);
