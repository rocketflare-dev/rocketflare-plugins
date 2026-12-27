/**
 * "Where reports go": an admin chooses the organisation's own repository, on Settings → Ideas & issues.
 * With no GitHub account to do it with, it says where reports go and what to connect.
 */
import {
  CheckCircleIcon,
  ExclamationTriangleIcon,
  LightBulbIcon,
} from '@heroicons/react/24/outline'
import { SectionPanel, SectionPanelSkeleton, usePermissions } from '@rocketflare/kit-sdk/ui-kit'
import { type FormEvent, useState } from 'react'
import {
  chosenRepositorySchema,
  ISSUE_REPORTS_SUBJECT,
  type IssueReportsRepository,
} from '../../contracts/index'
import {
  useChooseRepository,
  useClearRepository,
  useIssueReportsRepository,
} from '../hooks/useIssueReports'

export function RepositoryPanel() {
  const { can } = usePermissions()
  const { data, isError } = useIssueReportsRepository(can('manage', ISSUE_REPORTS_SUBJECT))
  if (isError) {
    return (
      <SectionPanel title="Ideas & issues">
        <p className="text-sm text-error">This setting could not be loaded.</p>
      </SectionPanel>
    )
  }
  if (!data) return <SectionPanelSkeleton rows={3} />
  return (
    <div className="space-y-4">
      <Overview repository={data} />
      <SectionPanel title="Where reports go">
        <div className="space-y-4">
          <Now repository={data} />
          <Choose repository={data} />
        </div>
      </SectionPanel>
    </div>
  )
}

/** The first panel of an integration's page, in the same order: what it is, on or not, what it does. */
function Overview({ repository }: { repository: IssueReportsRepository }) {
  const { chosen, deploymentRepo } = repository
  const clear = useClearRepository()
  const target = chosen?.repository ?? deploymentRepo
  const state = chosen?.problem ? 'problem' : target ? 'on' : 'setup'
  const look = {
    on: { label: 'On', Icon: CheckCircleIcon, tone: 'text-success' },
    problem: { label: 'Not working', Icon: ExclamationTriangleIcon, tone: 'text-error' },
    setup: { label: 'Not set up', Icon: ExclamationTriangleIcon, tone: 'text-warning' },
  }[state]
  return (
    <section className="surface-panel space-y-4">
      <div className="flex items-start gap-3">
        <span
          aria-hidden
          className="surface-inset grid size-10 shrink-0 place-items-center rounded-lg"
        >
          <LightBulbIcon className="size-6" />
        </span>
        <div className="min-w-0 flex-1 space-y-1">
          <h2 className="text-base font-semibold leading-6">Ideas & issues</h2>
          <p className="text-sm text-secondary">
            People describe a problem or an idea, and an agent logs it as a GitHub issue.
          </p>
        </div>
      </div>
      <div
        role="group"
        aria-label="On or off"
        className="surface-inset flex flex-wrap items-center justify-between gap-x-6 gap-y-3 rounded-[var(--radius-control)] px-4 py-3"
      >
        <div className="flex min-w-0 flex-1 basis-60 items-center gap-3">
          <look.Icon className={`size-6 shrink-0 ${look.tone}`} aria-hidden />
          <p className="text-sm text-secondary">
            <strong className="mr-2 text-base font-semibold text-[color:var(--text-primary)]">
              {look.label}
            </strong>
            {state === 'on' && 'People can share ideas and issues.'}
            {state === 'problem' && 'No report can be logged until this is put right.'}
            {state === 'setup' && 'Nobody can share anything until reports have somewhere to go.'}
          </p>
        </div>
        {chosen && !deploymentRepo && (
          <button
            type="button"
            className="btn btn-outline btn-sm"
            disabled={clear.isPending}
            onClick={() => clear.mutate(undefined)}
          >
            Turn off
          </button>
        )}
      </div>
      {clear.error && (
        <p role="alert" className="text-sm text-error">
          {clear.error.message}
        </p>
      )}
      <section className="space-y-2 border-t border-[color:var(--border-subtle)] pt-4">
        <h3 className="text-sm font-semibold">What it can do</h3>
        <ul className="list-disc space-y-0.5 pl-5 text-sm text-secondary">
          <li>Can ask a person questions about what they want to report, and write the draft</li>
          <li>Can create an issue in the repository below, once the person agrees</li>
          <li>Includes the person’s name and their conversation in the issue</li>
        </ul>
      </section>
    </section>
  )
}

const NEEDS_ACCOUNT =
  'To choose a repository of your own, connect your organisation’s GitHub account under Integrations first.'

/** Where they go today, and anything wrong with it. */
function Now({ repository }: { repository: IssueReportsRepository }) {
  const { chosen, connection, deploymentRepo } = repository
  if (!chosen) {
    return (
      <p className="text-sm">
        {deploymentRepo ? (
          <>
            Reports go to <strong>{deploymentRepo}</strong>, which whoever runs this app chose.{' '}
            {connection
              ? 'Choose a repository of your own to have them there instead.'
              : NEEDS_ACCOUNT}
          </>
        ) : connection ? (
          'Nowhere yet. Choose the GitHub repository reports are logged in.'
        ) : (
          `Nowhere yet. ${NEEDS_ACCOUNT}`
        )}
      </p>
    )
  }
  return (
    <>
      <p className="text-sm">
        Your organisation’s reports go to <strong>{chosen.repository}</strong>
        {connection && (
          <>
            , logged by your organisation’s GitHub account, <strong>{connection.account}</strong>
          </>
        )}
        .
      </p>
      {chosen.problem && (
        <div role="alert" className="alert alert-error text-sm">
          {chosen.problem} Until then no report can be logged, and none is sent anywhere else.
        </div>
      )}
      {chosen.isPublic && (
        <div role="alert" className="alert alert-warning text-sm">
          {chosen.repository} is public: anyone on the internet can read each report, the name of
          the person who made it and their whole conversation.
        </div>
      )}
    </>
  )
}

function Choose({ repository }: { repository: IssueReportsRepository }) {
  const { chosen, check, connection, deploymentRepo } = repository
  const choose = useChooseRepository()
  const clear = useClearRepository()
  const [typed, setTyped] = useState('')
  const [invalid, setInvalid] = useState<string | null>(null)
  const checking = check !== null && check.problem === null
  const busy = checking || choose.isPending || clear.isPending
  const failed = invalid ?? check?.problem ?? choose.error?.message ?? clear.error?.message

  const submit = (event: FormEvent) => {
    event.preventDefault()
    const parsed = chosenRepositorySchema.safeParse(typed)
    setInvalid(parsed.success ? null : (parsed.error.issues[0]?.message ?? 'Not a repository'))
    if (parsed.success) choose.mutate(parsed.data)
  }

  return (
    <div className="space-y-2">
      {connection?.status === 'connected' && (
        <form onSubmit={submit} className="flex flex-wrap items-end gap-2">
          <label className="w-full max-w-md space-y-1">
            <span className="text-sm">{chosen ? 'Another repository' : 'Repository'}</span>
            <input
              className="input input-bordered w-full"
              placeholder="owner/name"
              value={typed}
              onChange={event => setTyped(event.target.value)}
              disabled={busy}
            />
          </label>
          <button type="submit" className="btn btn-primary" disabled={busy || !typed.trim()}>
            Check and use
          </button>
        </form>
      )}
      <div aria-live="polite" className="text-sm">
        {checking && <p>Checking {check.repository} on GitHub…</p>}
        {!checking && failed && (
          <p className="text-error">
            {check?.problem && !invalid && <strong>{check.repository} is not in use. </strong>}
            {failed}
          </p>
        )}
      </div>
      {chosen && deploymentRepo && (
        <button
          type="button"
          className="btn btn-ghost btn-sm"
          disabled={busy}
          onClick={() => clear.mutate(undefined)}
        >
          Send them to {deploymentRepo} instead
        </button>
      )}
    </div>
  )
}
