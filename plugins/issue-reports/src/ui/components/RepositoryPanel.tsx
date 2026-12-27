/**
 * "Where reports go": an admin chooses the organisation's own repository. Draws nothing for anybody
 * who may not, and nothing while the organisation has no GitHub account and has chosen nothing, so an
 * app without the `github` plugin looks as it did.
 */
import { SectionPanel, usePermissions } from '@rocketflare/kit-sdk/ui-kit'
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

/** True when the person looking can name the first repository now, in `RepositoryPanel`. */
export function useCanChooseRepository(): boolean {
  const { can } = usePermissions()
  const { data } = useIssueReportsRepository(can('manage', ISSUE_REPORTS_SUBJECT))
  return data?.connection?.status === 'connected' && !data.chosen
}

export function RepositoryPanel() {
  const { can } = usePermissions()
  const { data } = useIssueReportsRepository(can('manage', ISSUE_REPORTS_SUBJECT))
  if (!data || (!data.connection && !data.chosen)) return null
  return (
    <SectionPanel title="Where reports go">
      <div className="space-y-4">
        <Now repository={data} />
        <Choose repository={data} />
      </div>
    </SectionPanel>
  )
}

/** Where they go today, and anything wrong with it. */
function Now({ repository }: { repository: IssueReportsRepository }) {
  const { chosen, connection, deploymentRepo } = repository
  if (!chosen) {
    return (
      <p className="text-sm">
        {deploymentRepo ? (
          <>
            Reports go to <strong>{deploymentRepo}</strong>, which whoever runs this app chose.
            Choose a repository of your own to have them there instead.
          </>
        ) : (
          'Nowhere yet. Choose the GitHub repository reports are logged in.'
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
          <label className="flex-1 min-w-60 space-y-1">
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
      {chosen && (
        <button
          type="button"
          className="btn btn-ghost btn-sm"
          disabled={busy}
          onClick={() => clear.mutate(undefined)}
        >
          {deploymentRepo ? `Send them to ${deploymentRepo} instead` : 'Stop logging reports here'}
        </button>
      )}
    </div>
  )
}
