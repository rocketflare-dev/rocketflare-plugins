---
name: web-knowledge-setup
description: Set up web search in this app (the `web-knowledge` plugin), so agents and chat can search the web and read pages on the organisation's own key with Tavily, Brave Search, Exa, Serper or Firecrawl. Helps choose a provider, turns the integration on, and fixes a refused key or missing tools. Use when someone asks to set up or fix web search. Not for the app's own knowledge search.
argument-hint: "[setup | troubleshoot]"
---

# /web-knowledge-setup: web search for this app

The key is each organisation's own. An owner or admin types it into the app. **Never ask for it in chat,
print it or put it in a file**; one that appears is replaced at the provider.

## 1. Check the app

```bash
pnpm plugin check web-knowledge
grep -E '^(FEATURES_ENABLED|OAUTH_ENCRYPTION_KEY)=' apps/web/.dev.vars | sed -E 's/=.+/=<set>/'
```

`FEATURES_ENABLED` must name `integrations`, in `.dev.vars` or the toml's `[vars]`, and
`OAUTH_ENCRYPTION_KEY` must be set.

## 2. Choose a provider

- **Tavily, Exa, Firecrawl** also read pages that need JavaScript.
- **Brave Search, Serper** search only. The app reads the pages itself, without JavaScript.

Prices change: send them to the provider's own page. Where to get each key: `WEB_SEARCH_PROVIDER_INFO` in
`packages/plugin-web-knowledge/src/contracts/index.ts`.

## 3. Connect (an owner or admin)

1. **Settings → Integrations → Web search**: choose the provider and how many results a search may return, and Save.
2. Connect, and paste the key. It is checked at once; a wrong one is refused and not kept.
3. **Tools**: Always allow, Needs approval or Off for each of the two.
4. Ask the chat something that needs the web.

`pnpm cli integrations settings web` shows the choices from a terminal.

## Troubleshoot

- **"The service refused that key"**: a key of another provider, or one copied short. Check the provider chosen first.
- **Changing the provider asked for a key again**: it should. A key is deleted with the provider it was for.
- **No tools in chat**: the integration is off, not connected, both tools are Off, or the person's role lacks
  `read Integration`.
- **A page is refused or needs approval**: only an address a person wrote or a search returned is read freely.
  Private addresses never are.
