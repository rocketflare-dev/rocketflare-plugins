-- m365 6.0.0: open again what the connectors 5.0.0 data migration left unreadable.
--
-- A DATA fragment, only for an app that ran that migration; it changes nothing in any other. Paste it
-- into `pnpm db:generate --custom --name plugin-m365-repair`, then `pnpm db:migrate`.
--
-- That migration copied sealed values as they were. One sealed by a kit from 1.15 on says
-- `v1.<key id>.`, and the kit binds such a value to its row, so it refuses one bound to nothing. Without
-- the label the same bytes are a value from before the key ring, which the kit opens.
--
-- It tells its own from the kit's: that migration wrote `kid` NULL, and the kit never does beside a
-- `v1` value. IDEMPOTENT: a repaired value no longer says `v1`.

-- 1. An organisation's own app secret. Nothing on its row says who sealed it, so this goes by the
--    unrepaired token beside it, and leaves alone an installation saved since the move or with
--    settings that migration did not write. BEFORE the tokens, which it reads.
UPDATE integration_installations i
SET own_app_secret_enc = regexp_replace(i.own_app_secret_enc, '^v1\.[^.]+\.', '')
FROM integration_connections c
JOIN integration_credentials t ON t.connection_id = c.id AND t.tenant_id = c.tenant_id
WHERE i.integration_id = 'm365'
  AND i.own_app_secret_enc LIKE 'v1.%'
  AND i.policy = '{"allowUserConnections": false, "extraScopes": [], "mcpServers": "off"}'::jsonb
  AND c.installation_id = i.id
  AND c.tenant_id = i.tenant_id
  AND t.name = 'access'
  AND t.kid IS NULL
  AND t.value_enc LIKE 'v1.%'
  AND i.updated_at < t.created_at;
--> statement-breakpoint

-- 2. The tokens.
UPDATE integration_credentials t
SET value_enc = regexp_replace(t.value_enc, '^v1\.[^.]+\.', '')
FROM integration_connections c
WHERE c.id = t.connection_id
  AND c.tenant_id = t.tenant_id
  AND c.integration_id = 'm365'
  AND t.kid IS NULL
  AND t.value_enc LIKE 'v1.%';
