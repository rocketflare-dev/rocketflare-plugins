-- web-knowledge 5.0.0: the provider, its key and the tool choices move to the kit (`kit:integrations`).
--
-- A DATA fragment, not DDL. Paste it into `pnpm db:generate --custom --name
-- plugin-web-knowledge-integrations`, AFTER the DDL migration of the upgrade if it made one, then
-- `pnpm db:migrate`. Nobody gives a key again.
--
-- THE KEY IS NOT OPENED OR SEALED AGAIN, but its `v1.<key id>.` label is left off. The kit binds each
-- `v1` value to its row, and 4.x's were bound to nothing, so the kit refuses one that still says `v1`.
-- Without the label the same bytes are a value from before the kit's key ring, which it opens under the
-- current or the previous key, and seals again, bound to its row, the first time it reads it.
--
-- `key_setting` names the provider the key was given for. Without it the kit sends the key nowhere.
--
-- IDEMPOTENT: every INSERT skips what exists, and the DELETE removes only what was moved. A row this
-- plugin could not have written (a provider it does not know) is left where it is.

-- 1. The provider, the number of results, the choice for each tool, and whether search was on.
INSERT INTO integration_installations (
  tenant_id, integration_id, enabled, app_mode, policy, settings, updated_by_user_id
)
SELECT
  s.tenant_id,
  'web',
  s.enabled,
  'operator',
  '{"allowUserConnections": false, "extraScopes": []}'::jsonb || COALESCE((
    SELECT jsonb_build_object('tools', jsonb_object_agg(
      t.now_named,
      jsonb_build_object('approval', CASE
        WHEN s.tools ->> t.was_named IN ('allow', 'ask', 'off') THEN s.tools ->> t.was_named
        ELSE 'ask'
      END)
    ))
    FROM (VALUES ('web_search', 'web_search'), ('fetch_page', 'web_fetch_page')) AS t (was_named, now_named)
    WHERE jsonb_exists(s.tools, t.was_named)
    HAVING count(*) > 0
  ), '{}'::jsonb),
  jsonb_build_object(
    'provider', s.provider,
    'maxResults', least(greatest(s.max_results, 1), 10)::text
  ),
  s.updated_by_user_id
FROM web_search_settings s
WHERE s.provider IN ('tavily', 'brave', 'exa', 'serper', 'firecrawl')
ON CONFLICT DO NOTHING;
--> statement-breakpoint

-- 2. The connection, under the settings row's id, for each organisation that had a key.
INSERT INTO integration_connections (
  id, tenant_id, installation_id, integration_id, owner_type, owner_user_id, slot, label,
  key_setting, state, created_by_user_id, created_at
)
SELECT
  s.id,
  s.tenant_id,
  i.id,
  'web',
  'org',
  NULL,
  'default',
  CASE s.provider
    WHEN 'tavily' THEN 'Tavily'
    WHEN 'brave' THEN 'Brave Search'
    WHEN 'exa' THEN 'Exa'
    WHEN 'serper' THEN 'Serper'
    ELSE 'Firecrawl'
  END,
  s.provider,
  'healthy',
  s.updated_by_user_id,
  s.created_at
FROM web_search_settings s
JOIN integration_installations i
  ON i.tenant_id = s.tenant_id AND i.integration_id = 'web'
  AND i.settings ->> 'provider' = s.provider
WHERE s.api_key_enc IS NOT NULL
ON CONFLICT DO NOTHING;
--> statement-breakpoint

-- 3. Its key, still sealed, without the label (above).
INSERT INTO integration_credentials (tenant_id, connection_id, name, value_enc, kid)
SELECT
  s.tenant_id,
  s.id,
  'apiKey',
  regexp_replace(s.api_key_enc, '^v1\.[^.]+\.', ''),
  NULL
FROM web_search_settings s
JOIN integration_connections c ON c.id = s.id AND c.tenant_id = s.tenant_id
WHERE s.api_key_enc IS NOT NULL
ON CONFLICT DO NOTHING;
--> statement-breakpoint

-- 4. Empty the 4.x table, only what was moved: the key where there was one, else the settings.
DELETE FROM web_search_settings s
WHERE EXISTS (
  SELECT 1 FROM integration_credentials k
  WHERE k.connection_id = s.id AND k.tenant_id = s.tenant_id AND k.name = 'apiKey'
) OR (
  s.api_key_enc IS NULL AND EXISTS (
    SELECT 1 FROM integration_installations i
    WHERE i.tenant_id = s.tenant_id AND i.integration_id = 'web'
      AND i.settings ->> 'provider' = s.provider
  )
);
