/**
 * Settings → Inbox: the address this organisation receives on, who may send to it, and whether
 * mail must authenticate. Read-only without `manage InboxSettings`.
 *
 * The domain half of the address is whatever Cloudflare Email Routing routes to this Worker, which
 * the app cannot know — the page shows this site's host as the likely one and says so.
 */

import {
  ApiError,
  formatDateTime,
  SectionPanel,
  SectionPanelSkeleton,
  SettingInput,
  SettingRow,
  SettingToggle,
  showToast,
  usePermissions,
} from '@rocketflare/kit-sdk/ui-kit'
import {
  INBOX_CONFIRMATION_WINDOW_HOURS,
  INBOX_LOCAL_PART_RE,
  INBOX_SENDER_RE,
  type InboxSettings as Settings,
} from '@rocketflare/plugin-inbox/contracts'
import { useInboxSettings, useUpdateInboxSettings } from '@rocketflare/plugin-inbox/ui/public'
import { useState } from 'react'

export default function InboxSettingsPage() {
  const settings = useInboxSettings()
  if (settings.isPending) return <SectionPanelSkeleton rows={4} />
  if (settings.isError || !settings.data) {
    return (
      <SectionPanel title="Inbox">
        <p className="text-sm text-error">The inbox settings could not be loaded.</p>
      </SectionPanel>
    )
  }
  return <SettingsForm key={String(settings.data.updatedAt)} settings={settings.data} />
}

function parseSenders(text: string): string[] {
  return text
    .split(/[\s,;]+/)
    .map(s => s.trim().toLowerCase())
    .filter(Boolean)
}

function SettingsForm({ settings }: { settings: Settings }) {
  const { can } = usePermissions()
  const canManage = can('manage', 'InboxSettings')
  const update = useUpdateInboxSettings()
  const [enabled, setEnabled] = useState(settings.enabled)
  const [localPart, setLocalPart] = useState(settings.localPart ?? '')
  const [senders, setSenders] = useState(settings.allowedSenders.join('\n'))
  const [requireAuth, setRequireAuth] = useState(settings.requireAuthentication)
  const [ingest, setIngest] = useState(settings.ingestToKnowledge)

  const parsedSenders = parseSenders(senders)
  const badSender = parsedSenders.find(s => !INBOX_SENDER_RE.test(s))
  const localPartError =
    localPart && !INBOX_LOCAL_PART_RE.test(localPart)
      ? 'Lower-case letters, digits, dots, dashes or underscores'
      : undefined
  const windowOpen =
    settings.confirmationWindowUntil !== null &&
    new Date(settings.confirmationWindowUntil) > new Date()
  const host = typeof window === 'undefined' ? 'your-domain' : window.location.hostname

  const save = () =>
    update.mutate(
      {
        enabled,
        ...(localPart && { localPart }),
        allowedSenders: parsedSenders,
        requireAuthentication: requireAuth,
        ingestToKnowledge: ingest,
      },
      {
        onSuccess: () => showToast('Inbox settings saved', 'success'),
        onError: err =>
          showToast(err instanceof ApiError ? err.message : 'Could not save the settings', 'error'),
      }
    )

  return (
    <SectionPanel
      title="Inbox"
      description="Receive forwarded email (receipts, invoices, notices) through Cloudflare Email Routing."
    >
      <SettingInput
        id="inbox-local-part"
        label="Address"
        description={
          localPart
            ? `Mail to ${localPart}@${host} (and ${localPart}+anything@${host}) arrives here, once Email Routing sends that address to this app.`
            : 'The part before the @. Email Routing must send this address to this app.'
        }
        value={localPart}
        onChange={v => setLocalPart(v.trim().toLowerCase())}
        placeholder="receipts"
        disabled={!canManage}
        error={localPartError}
      />
      <SettingRow
        label="Allowed senders"
        description="One per line: an address (me@gmail.com) or a whole domain (@example.com). A forwarded message is accepted when the forwarding mailbox or the original sender is listed. A forwarding confirmation from Gmail or Proton is let through ahead of this list only while the setup window below is open."
        htmlFor="inbox-senders"
      >
        <div className="w-full sm:w-72">
          <textarea
            id="inbox-senders"
            className={`textarea textarea-sm w-full ${badSender ? 'textarea-error' : ''}`}
            rows={4}
            value={senders}
            onChange={e => setSenders(e.target.value)}
            disabled={!canManage}
          />
          {badSender && (
            <p className="mt-1 text-xs text-error">Not an address or domain: {badSender}</p>
          )}
        </div>
      </SettingRow>
      <SettingToggle
        id="inbox-require-auth"
        label="Require authentication"
        description="Refuse mail unless SPF, DKIM or DMARC passed. Leave on: it is what stops anyone forging an allowed sender."
        checked={requireAuth}
        onChange={setRequireAuth}
        disabled={!canManage}
      />
      <SettingToggle
        id="inbox-knowledge"
        label="Add to knowledge base"
        description="Index each message and its PDF or document attachments so chat and agents can search them. Deleting a message removes it from search too."
        checked={ingest}
        onChange={setIngest}
        disabled={!canManage}
      />
      <SettingToggle
        id="inbox-enabled"
        label="Accept mail"
        description="Off: everything is bounced, except a forwarding confirmation while the setup window is open."
        checked={enabled}
        onChange={setEnabled}
        disabled={!canManage || !localPart}
      />
      <SettingRow
        label="Forwarding setup window"
        description={
          windowOpen
            ? `Forwarding confirmations are accepted until ${formatDateTime(settings.confirmationWindowUntil)}.`
            : `Opens for ${INBOX_CONFIRMATION_WINDOW_HOURS} hours when the address is set, or here when you are setting up forwarding again. While open, mail from a provider's own domain (not only its confirmation) can reach the inbox.`
        }
        htmlFor="inbox-expect-confirmation"
      >
        <button
          id="inbox-expect-confirmation"
          type="button"
          className="btn btn-sm"
          disabled={!canManage || !settings.localPart || update.isPending}
          onClick={() =>
            update.mutate(
              { expectForwardingConfirmation: true },
              { onSuccess: () => showToast('Setup window opened', 'success') }
            )
          }
        >
          Open the setup window
        </button>
      </SettingRow>
      {canManage && (
        <div className="flex justify-end pt-4">
          <button
            type="button"
            className="btn btn-primary btn-sm"
            disabled={update.isPending || Boolean(badSender) || Boolean(localPartError)}
            onClick={save}
          >
            Save
          </button>
        </div>
      )}
    </SectionPanel>
  )
}
