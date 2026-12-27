-- freeagent 5.0.0: the connection moves to the kit (`kit:integrations`), in place.
--
-- A DATA fragment, not DDL: the host generated the DDL from the 5.0.0 schema (`pnpm db:generate
-- --name plugin-freeagent-5.0.0`). Paste this into `pnpm db:generate --custom --name
-- plugin-freeagent-integrations`, AFTER that migration, then `pnpm db:migrate`.
--
-- It copies each organisation's connection, its sealed tokens and the environment they belong to
-- into the kit's tables, moves the state of the sync to `freeagent_books`, points the mirrored books
-- at the kit's connection, and empties `freeagent_connections`. Nobody reconnects, and the sync goes
-- on from its cursors.
--
-- THE SEALED TOKENS ARE NOT OPENED OR SEALED AGAIN, but the `v1.<key id>.` label is left off. The kit
-- binds each `v1` value to its row, and 4.x's were bound to nothing, so the kit refuses one that still
-- says `v1`. Without the label the same bytes are a value from before the kit's key ring, which it
-- opens under the current or the previous key, and seals again, bound to its row, the first time it
-- reads it.
--
-- IDEMPOTENT: every INSERT skips what exists, every UPDATE touches only rows not yet pointed at a
-- connection, the DELETE removes only what was copied. A second run changes nothing. The empty table
-- stays for one release; the next major version drops it.

-- 1. The integration is on for each organisation that had connected.
INSERT INTO integration_installations (
  tenant_id, integration_id, enabled, app_mode, policy, settings, updated_by_user_id
)
SELECT
  c.tenant_id,
  'freeagent',
  true,
  'operator',
  '{"allowUserConnections": false, "extraScopes": []}'::jsonb,
  '{}'::jsonb,
  c.connected_by_user_id
FROM freeagent_connections c
ON CONFLICT DO NOTHING;
--> statement-breakpoint

-- 2. The connection, under the same id and in the environment it was made in.
INSERT INTO integration_connections (
  id, tenant_id, installation_id, integration_id, owner_type, owner_user_id, slot, label,
  environment, state, last_problem, created_by_user_id, created_at
)
SELECT
  c.id,
  c.tenant_id,
  i.id,
  'freeagent',
  'org',
  NULL,
  'default',
  COALESCE(NULLIF(left(c.company_name, 200), ''), 'FreeAgent'),
  c.environment,
  CASE c.status WHEN 'connected' THEN 'healthy' ELSE 'needs_reconnect' END,
  CASE WHEN c.status <> 'connected' THEN jsonb_build_object(
    'code', 'needs_reconnect',
    'message', 'FreeAgent refused the connection. Reconnect it.',
    'at', to_jsonb(COALESCE(c.last_error_at, now()))
  ) END,
  c.connected_by_user_id,
  c.connected_at
FROM freeagent_connections c
JOIN integration_installations i ON i.tenant_id = c.tenant_id AND i.integration_id = 'freeagent'
ON CONFLICT DO NOTHING;
--> statement-breakpoint

-- 3. Its tokens, still sealed, without the label (above). A refused connection's are dead: not copied.
INSERT INTO integration_credentials (tenant_id, connection_id, name, value_enc, kid, expires_at)
SELECT
  c.tenant_id,
  c.id,
  t.name,
  regexp_replace(t.value_enc, '^v1\.[^.]+\.', ''),
  NULL,
  t.expires_at
FROM freeagent_connections c
JOIN integration_connections k ON k.id = c.id AND k.tenant_id = c.tenant_id
CROSS JOIN LATERAL (VALUES
  ('refresh', c.refresh_token_enc, NULL::timestamptz),
  ('access', c.access_token_enc, c.access_token_expires_at)
) AS t (name, value_enc, expires_at)
WHERE c.status = 'connected' AND t.value_enc IS NOT NULL
ON CONFLICT DO NOTHING;
--> statement-breakpoint

-- 4. How the sync was doing, and whose books it holds.
INSERT INTO freeagent_books (
  tenant_id, connection_id, environment, company_name, company_currency,
  last_sync_started_at, last_sync_at, last_error, last_error_at
)
SELECT
  c.tenant_id,
  c.id,
  c.environment,
  c.company_name,
  c.company_currency,
  c.last_sync_started_at,
  c.last_sync_at,
  c.last_error,
  c.last_error_at
FROM freeagent_connections c
JOIN integration_connections k ON k.id = c.id AND k.tenant_id = c.tenant_id
ON CONFLICT DO NOTHING;
--> statement-breakpoint

-- 5. The books and their cursors point at the connection, so removing it removes them.
UPDATE freeagent_sync_state t SET connection_id = b.connection_id
FROM freeagent_books b WHERE b.tenant_id = t.tenant_id AND t.connection_id IS NULL;
--> statement-breakpoint
UPDATE freeagent_bank_accounts t SET connection_id = b.connection_id
FROM freeagent_books b WHERE b.tenant_id = t.tenant_id AND t.connection_id IS NULL;
--> statement-breakpoint
UPDATE freeagent_bank_transactions t SET connection_id = b.connection_id
FROM freeagent_books b WHERE b.tenant_id = t.tenant_id AND t.connection_id IS NULL;
--> statement-breakpoint
UPDATE freeagent_explanations t SET connection_id = b.connection_id
FROM freeagent_books b WHERE b.tenant_id = t.tenant_id AND t.connection_id IS NULL;
--> statement-breakpoint
UPDATE freeagent_categories t SET connection_id = b.connection_id
FROM freeagent_books b WHERE b.tenant_id = t.tenant_id AND t.connection_id IS NULL;
--> statement-breakpoint
UPDATE freeagent_contacts t SET connection_id = b.connection_id
FROM freeagent_books b WHERE b.tenant_id = t.tenant_id AND t.connection_id IS NULL;
--> statement-breakpoint
UPDATE freeagent_bills t SET connection_id = b.connection_id
FROM freeagent_books b WHERE b.tenant_id = t.tenant_id AND t.connection_id IS NULL;
--> statement-breakpoint
UPDATE freeagent_invoices t SET connection_id = b.connection_id
FROM freeagent_books b WHERE b.tenant_id = t.tenant_id AND t.connection_id IS NULL;
--> statement-breakpoint

-- 6. Empty the 4.x table, only what was copied.
DELETE FROM freeagent_connections c
WHERE EXISTS (
  SELECT 1 FROM integration_connections k WHERE k.id = c.id AND k.tenant_id = c.tenant_id
);
