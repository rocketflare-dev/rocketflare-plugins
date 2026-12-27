# @rocketflare/plugin-inbox

Inbound email for your app: forward receipts, invoices and notices to an address on your domain and
they arrive parsed, with their attachments, ready for other plugins to act on. Mail reaches the
Worker through **Cloudflare Email Routing** and the kit's `email` entry. Each organisation picks a
local part (`receipts`). Mail to `receipts@<your domain>`, or `receipts+anything@`, is checked
against the organisation's sender allow-list and the SPF, DKIM and DMARC verdicts Cloudflare
recorded. Accepted mail is stored raw in R2 and parsed in a queued job. Other plugins subscribe to
parsed messages through the `inbox:consumers` extension.

## What it adds

| Area | What you get |
|---|---|
| Email | A catch-all `emailHandlers` entry. Unknown addresses, senders that aren't allowed and failed authentication are bounced with a reason the forwarding mailbox shows |
| UI | **Inbox**: messages, sender and forwarder, authentication verdicts, text body, attachments, raw/HTML downloads, reprocess and delete. **Settings → Inbox**, in the Workspace group: address, allow-list, require authentication, on/off |
| Forward as attachment | Each `message/rfc822` part of a message (Gmail's "Forward as attachment", with or without a disposition) becomes a **message of its own**, linked to the forward it came in: its own sender, subject, date and attachments, the forward's authentication verdict, and who forwarded it. An embedded email already received is linked, not stored again. Nesting stops at 3 levels, 50 emails per message and 50 in total per delivery |
| Forwarding | Gmail and Proton forwarding confirmations are let through ahead of the allow-list during a 24-hour setup window (opened when the address is set, or from Settings), must authenticate as the provider, and show their **code and link** (on the provider's host only) at the top of the message |
| Knowledge | Each parsed message (headers + text) and its PDF/Office/HTML/text attachments are indexed into the kit's knowledge base (`inbox:message`, `inbox:attachment`), so chat can search your mail. Upserted on reprocess, removed on delete, switchable in Settings |
| Agent tools | `inbox_list_messages` and `inbox_get_message`, both read-only |
| Extension | `inbox:consumers`: a plugin contributes `{ id, onMessage(message, ctx) }` and is called once per parsed message — so once per embedded email of a forward — with attachment refs it reads through `readInboxAttachment`, and `parentMessageId` / `forwardedBy` / `forwardedMessageIds` for forwarded mail |
| API | `GET/PUT /api/inbox/settings`, `GET /api/inbox/messages`, `GET /api/inbox/messages/:id`, `…/:id/raw`, `…/:id/html`, `GET /api/inbox/attachments/:id`, `POST …/:id/reprocess`, `DELETE …/:id` |
| Data | `inbox_settings`, `inbox_messages` and `inbox_attachments`, all with row-level security, and `inbox_local_part_holds` (cross-tenant, no RLS). Bytes live in R2 under `tenants/<id>/inbox/` and are purged with the tenant |
| CLI | `rocketflare inbox list [--status]` and `rocketflare inbox status` |
| Skill | `/inbox`: Email Routing setup, Gmail and Proton forwarding, testing, troubleshooting |

## Install

Needs a Rocketflare 1.x kit (a package plugin on `@rocketflare/kit-sdk`; 3.x is the tree plugin for
kit 0.48 to 0.52), the receiving domain on Cloudflare with Email Routing enabled and a rule that
sends the address to the Worker, the kit's `FILES` (R2) and `JOBS_QUEUE` bindings, and its
knowledge surface (`feature-knowledge`) for indexing.

```bash
pnpm plugin add https://github.com/rocketflare-dev/rocketflare-plugins.git@inbox-v4.1.1 --subdir plugins/inbox
pnpm plugin add … --apply
pnpm db:generate --name plugin-inbox-4.0.0 && pnpm db:migrate
```

The first command prints the plan and stops; `--apply` installs. Then run `/inbox setup`. Release
notes: `docs/upgrades/` beside this package.

## Where it sits

Imports: `@rocketflare/kit-contracts`, `@rocketflare/kit-sdk`, `postal-mime`. Its tests also import
`@rocketflare/kit-core` (`devDependencies`).

Imported by: the app's plugin barrels (`apps/web/src/plugins/schema.ts` and
`packages/shared/src/plugins/index.ts` import the package; `server.ts`, `ui.ts` and the CLI barrel
import the scaffold's assembly files), its scaffold (below), and any plugin that consumes parsed
mail through `./server` and `./contracts`.

## Folders

| Folder | What lives there |
|---|---|
| `src/` | the engine; at its root the entries `server.ts` (the `ServerPlugin`: the catch-all email handler, the parse job, the tools, the grants, and the consumer contract re-exported for other plugins), `public.ts` (the scaffold's door) and `gated.ts` (the readers and `forgetInboxMessagesFrom`, behind the kill switch) |
| `src/contracts/` | `inboxShared` (subjects `InboxMessage`, `InboxSettings`), the schemas the routes, pages and CLI parse, `inboxExtensions`, the limits |
| `src/jobs/` | the `inbox.parse` handler, an adapter over `services/parse.ts` |
| `src/schema/` | the four `inbox_*` tables |
| `src/services/` | `receive.ts` (the email half: decide, store, queue), `rules.ts` (the pure checks: addresses, authentication, confirmations, parts), `parse.ts`, `forwarded.ts` (embedded messages), `knowledge.ts`, `settings.ts`, `requests.ts` (one service per route) |
| `src/tools/` | the two read-only agent tools, each with its `egress` answer |
| `src/ui/` | the engine's UI half: query keys, and the hooks the pages call (`ui/public.ts`) |
| `skills/` | the `/inbox` skill |
| `scaffold/` | the files an app is handed, each at its path in the app (below) |
| `tests/` | the engine's tests, one folder per test project (`config`) |

## Public and private

Public is what `package.json` `exports` lists; every other module is private. A plugin has no
kit-internal tier.

- `./server`: `./src/server.ts`, the engine's `ServerPlugin` (`inboxEngine`, its authed routes left to the scaffold), `InboxConsumer`, `InboxParsedMessage`, the gated readers and `forgetInboxMessagesFrom`
- `./public`: `./src/public.ts`, what the scaffold's routes and tests call
- `./ui`: `./src/ui/index.ts`, the engine's UI half (no pages); only the UI assembly imports it, and it ships in the main bundle
- `./ui/public`: `./src/ui/public.ts`, the hooks the pages call; lazy, never in the main bundle
- `./contracts`: `./src/contracts/index.ts`, the `SharedPlugin`, its schemas and `inboxExtensions`
- `./schema`: `./src/schema/index.ts`, the tables, which the schema barrel re-exports

## How it works

Cloudflare Email Routing → the kit's `email` entry → `emailHandlers` (this plugin claims `*`) →
`services/receive.ts` → R2 + `inbox_messages` → `inbox.parse` → `services/parse.ts` → every
`inbox:consumers` extension, read from the job context's units at call time → the knowledge base.

The package is the ENGINE; the SCAFFOLD is the example an app is handed to rewrite. `pnpm plugin
add` copies `scaffold/` into the app once, each file at the path it shows, and from then on those
files are the app's:

- `apps/web/src/plugins/inbox/server.ts`: the server assembly, `withRoutes(inboxEngine, { mounts })`
- `apps/web/src/plugins/inbox/ui.ts`: the UI assembly, `withPages(inboxUiEngine, { routes, nav, settingsTabs })`
- `apps/web/src/plugins/inbox/api/routes.ts`: `/api/inbox`, thin over `./public`
- `apps/web/src/plugins/inbox/ui/pages/InboxPage.tsx` and `InboxSettings.tsx`: lazy
- `apps/web/src/plugins/inbox/tests/api/routes/forwarded.test.ts`, `inbox-order.test.ts`, `inbox.test.ts`, `sender-trust.test.ts`: they set the inbox up through `PUT /api/inbox/settings`, so all of them are route tests
- `apps/cli/src/plugins/inbox/index.ts`: `rocketflare inbox list|status`

The email handler is the engine's, not the scaffold's: Email Routing delivers to the Worker's
`email` entry, which dispatches by local part. The message is the runtime's own
(`PluginEmailMessage` from `@rocketflare/kit-sdk/email`: Cloudflare's `ForwardableEmailMessage` in
the app), of which `receive.ts` reads only the kit's neutral members.

## Building on it

```ts
import { inboxExtensions } from '@rocketflare/plugin-inbox/contracts'
import { type InboxConsumer, readInboxAttachment } from '@rocketflare/plugin-inbox/server'

const receipts: InboxConsumer = {
  id: 'receipts',
  async onMessage(message, ctx) {
    // Quick and idempotent: enqueue your own job, keyed on message.messageId.
    await ctx.enqueue({
      type: 'receipts.extract',
      payload: { tenantId: message.tenantId, messageId: message.messageId },
    })
  },
}

export const receiptsEngine = {
  // …
  extensions: inboxExtensions({ consumers: [receipts] }),
}
```

Declare `requires: { plugins: ["inbox"] }` in your `plugin.json`. `readInboxAttachment` and
`readInboxHtml` answer 404 `domain_unavailable` while inbox is turned off for the organisation.

A unit that erases a person calls `forgetInboxMessagesFrom(ctx, tenantId, address,
ctx.storage())` (`./server`, gated the same way): it deletes every message in that organisation
whose `From:` (or, without one, envelope sender) is the address, case-insensitively, with its
attachments, knowledge documents and stored objects, and answers how many. It checks no role (the
caller decides who may erase), logs nothing and writes no activity row, so the address is not kept
by the erasure itself. Mail the address only forwarded stays. Run it from a job for a sender with
many messages.

## Who sees what

Every member can read the inbox and its attachments. Owners and admins change the settings,
reprocess messages and delete them.

## Where a new thing goes

- **A route**: a service in `src/services/requests.ts` that guards first, exported from
  `src/public.ts`; the handler goes in the scaffold's `api/routes.ts`.
- **A check on an incoming message**: a pure function in `services/rules.ts` with its case in
  `tests/config/rules.test.ts`, called from `receive.ts` before any write.
- **Something done with every parsed message**: an `inbox:consumers` contribution from the plugin
  that wants it, not code here.
- **A tool**: `src/tools/inbox-tools.ts`, with its `egress` answer declared.

## Rules you must not break

- The engine (`src/`) imports only the kit packages a plugin may import and itself: never the
  scaffold, never an app file.
- Tables, job types, events and routes are namespaced with the plugin's id.
- **`email()` stays cheap.** `receiveMessage` decides (address → organisation, allow-list,
  authentication), stores the raw bytes, writes ONE row and enqueues. No MIME parsing there —
  that is `inbox.parse`, which has the queue's retries and its own CPU budget.
- **Refuse before you write.** Every rejection is `message.setReject(reason)` (a permanent bounce
  the forwarding mailbox shows its owner) and happens before any R2 or Postgres write. A throw
  AFTER the decision is rethrown by the kit as a temporary failure, so the sender retries.
- **The one unscoped query** is `settingsForLocalPart` — a message names an address, not a
  tenant. It is in `unscopedAllowlist` with its reason; every other query carries `tenant_id`.
- **R2 keys live under `tenants/<id>/inbox/<message id>/`** (`messagePrefix`), so the kit's
  tenant purge removes them and deleting a message is one prefix.
- **Never render a body.** The HTML body and raw `.eml` are served as `attachment` with
  `nosniff`; the UI shows the text body only. These are bytes a stranger chose.
- **Parse is idempotent.** Attachments are unique per (message, sha256) and upserted, so a
  reprocess keeps attachment ids a consumer may have stored. Consumers must be idempotent too.
- **Forwarded as attachment** (`services/forwarded.ts`): postal-mime runs with
  `forceRfc822Attachments`, so every `message/rfc822` part — with or without a disposition — is
  an attachment, never merged into the parent body. Each becomes a CHILD message: its own row
  (`parent_message_id`, `forward_depth`, `source_sha256`), its own R2 prefix, the embedded
  headers (read from the header block only), the PARENT's `auth` (the inner signatures cannot be
  verified) and `forwarded_by` (the top-level envelope sender), then its own `inbox.parse`. The
  parent keeps the `.eml` row with `expanded_message_id` set; such rows are excluded from consumer
  `attachments`, knowledge and the parent's `attachment_count`. Idempotency is the unique
  `(tenant_id, parent_message_id, source_sha256)` index plus the per-tenant Message-ID index (an
  email already received is LINKED, not stored again) — never memory. Caps:
  `INBOX_FORWARD_MAX_DEPTH` (3; at the cap parts stay plain `.eml`s), `INBOX_FORWARD_MAX_CHILDREN`
  (50 per message; the rest stay attachments and the message's `error` says so) and
  `INBOX_FORWARD_MAX_TOTAL` (50 per delivery, however deep it nests: `root_message_id` carries the
  top message through the tree and a conditional increment of its `forward_tree_count` is the
  claim). A child still `received` when its parent is re-run is re-enqueued, so a failed enqueue
  cannot strand it — consumers must tolerate the rare second call. Deleting a parent leaves its
  children (`parent_message_id` is `set null`); each is deleted on its own.
- **Consumers** (`InboxConsumer`, exported from `./server`) are read from the job context
  (`extensions(ctx, key)`), never at module load, and called for `kind = 'message'` only, never
  for forwarding confirmations — once per message, so once per embedded email (a child carries
  `parentMessageId`/`forwardedBy`; a parent lists `forwardedMessageIds`). A consumer's throw is
  logged and written to the message's `error`; it does not stop the others and does not retry the
  job.
- **Knowledge** (`services/knowledge.ts`): after consumers, a parsed message (headers + text) and
  each non-image attachment are ingested with `source: 'inbox:message' | 'inbox:attachment'` and
  the row's id as `externalId` — upserts, so a reprocess is safe. Best-effort: failures land on the
  message's `error`, never fail the job. Files need an owner: the settings' last editor, else the
  oldest holder of the app's top role, asked of `ctx.contracts.roles` (never a role name).
  Deleting a message calls `forgetMessage` BEFORE the rows go (the ids are the keys).
- **Who a message says it is.** `parseAddressHeader` (postal-mime's `addressParser`) reads exactly
  one mailbox from `From:` for both the allow-list and the stored row; a list, a group or an
  address in a display name or comment matches nothing. `parseAuthenticationResults` reads only
  the first `mx.cloudflare.net` header, per result by position, keeping the domain each verdict
  vouches for. `acceptMessage` requires that the pass be for the identity that matched: an
  allow-listed envelope needs its domain authenticated (SPF, or an aligned DKIM/DMARC), a From-only
  match needs the From domain authenticated and is refused on `dmarc=fail`. Forwarding keeps
  working by listing the forwarding mailbox.
- **Forwarding confirmations** (Gmail's `forwarding-noreply@google.com`, Proton domains) are
  accepted ahead of the allow-list and the off switch only while the setup window is open
  (`confirmation_window_until`, `INBOX_CONFIRMATION_WINDOW_HOURS`: set when the address is set, or
  `expectForwardingConfirmation` on PUT), and must authenticate as the provider's own domain.
  Outside the window the ordinary rules apply. Links are kept only on the provider's host.
- **A local part stays with its organisation** for `INBOX_LOCAL_PART_HOLD_DAYS` after it is given
  up (`inbox_local_part_holds`, which outlives the tenant): another organisation gets 409
  `inbox_local_part_taken`, the former holder may take it back.

## Testing it

The engine's tests are in `tests/<project>/` and run in the plugin repository's CI. In an app they
run on request: `TEST_KIT_PACKAGES=plugin-inbox pnpm test`. `pnpm --filter
@rocketflare/plugin-inbox typecheck` compiles the package alone. The scaffold's route tests are the
app's: `pnpm test api apps/web/src/plugins/inbox`.

## Known gaps

- Bounced messages aren't stored or listed. The bounce reason goes only to the forwarding mailbox
  and the Worker log.
- One local part per organisation.
- No outbound replies.
- The routing rule is a manual dashboard step; provisioning doesn't create it.
- The HTML body is a download only and is never rendered in the app.
- A message split out of a forward carries the forward's SPF/DKIM/DMARC verdict; its own
  signatures can't be checked once it has been re-wrapped.
- Messages received before 3.7.0 aren't split until they are reprocessed.
