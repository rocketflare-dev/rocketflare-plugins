/**
 * FreeAgent: how the copy of the books is doing, the organisation's unexplained bank transactions and
 * its recent invoices, from the mirror. Connecting is in Settings → Integrations. Two plain tables — the place to see what a receipts matcher (or a person) still has to
 * explain, and who still owes money. Amounts are shown exactly as FreeAgent sent them.
 */
import { BanknotesIcon } from '@heroicons/react/24/outline'
import {
  EmptyState,
  formatDateTime,
  PageHeader,
  PaginationControls,
  SectionPanel,
  SkeletonRows,
  timeAgo,
  usePermissions,
} from '@rocketflare/kit-sdk/ui-kit'
import { FREEAGENT_SUBJECT, type FreeAgentStatus } from '@rocketflare/plugin-freeagent/contracts'
import {
  useFreeAgentInvoices,
  useFreeAgentStatus,
  useFreeAgentTransactions,
  useSyncFreeAgent,
} from '@rocketflare/plugin-freeagent/ui/public'
import { useState } from 'react'
import { Link } from 'react-router'

function Money({ value, currency }: { value: string | null; currency?: string | null }) {
  if (value === null) return <span className="opacity-50">—</span>
  const negative = value.trim().startsWith('-')
  return (
    <span className={`font-mono tabular-nums ${negative ? 'text-error' : ''}`}>
      {value}
      {currency ? ` ${currency}` : ''}
    </span>
  )
}

/** Where FreeAgent is connected. A link only for whoever that page opens to. */
function ConnectionSettings() {
  const { can } = usePermissions()
  if (!can('manage', 'Integration')) return <>Settings → Integrations</>
  return (
    <Link to="/settings/integrations/freeagent" className="link">
      Settings → Integrations
    </Link>
  )
}

export default function FreeAgentPage() {
  const status = useFreeAgentStatus()
  return (
    <div className="space-y-4">
      <PageHeader
        title="FreeAgent"
        description={
          status.data?.companyName
            ? `${status.data.companyName}. Copied from FreeAgent every hour.`
            : 'Your FreeAgent books, copied here every hour.'
        }
      />
      {status.isPending ? (
        <SectionPanel>
          <SkeletonRows rows={6} />
        </SectionPanel>
      ) : status.isError || !status.data ? (
        <SectionPanel>
          <p className="text-sm text-error">The FreeAgent status could not be loaded.</p>
        </SectionPanel>
      ) : status.data.status === null ? (
        <SectionPanel>
          <EmptyState
            icon={BanknotesIcon}
            message="FreeAgent is not connected"
            description="An admin connects the organisation's FreeAgent company in Settings → Integrations."
          />
        </SectionPanel>
      ) : (
        <>
          {/* A finished sync gives the button back. */}
          <SyncStatus
            key={`${status.data.lastSyncAt?.getTime()} ${status.data.lastErrorAt?.getTime()}`}
            status={status.data}
          />
          <UnexplainedTransactions />
          <RecentInvoices />
        </>
      )}
    </div>
  )
}

/** Why the books are not being copied, and who puts it right. Null while they are. */
function stoppedBecause(status: FreeAgentStatus) {
  if (status.status === 'needs_reconnect')
    return (
      <>
        FreeAgent has to be connected again. An admin does that in <ConnectionSettings />.
      </>
    )
  if (status.status === 'disconnected')
    return (
      <>
        FreeAgent is disconnected. These are the books as they were last copied. An admin connects
        it again, or removes it and this copy, in <ConnectionSettings />.
      </>
    )
  if (status.status === 'turned_off')
    return (
      <>
        FreeAgent is turned off. These are the books as they were last copied. An admin turns it on
        in <ConnectionSettings />.
      </>
    )
  return null
}

const n = (count: number, one: string) => `${count} ${one}${count === 1 ? '' : 's'}`

function SyncStatus({ status }: { status: FreeAgentStatus }) {
  const { counts } = status
  const { can } = usePermissions()
  const sync = useSyncFreeAgent()
  const stopped = stoppedBecause(status)
  const moved =
    status.connectionEnvironment !== null && status.connectionEnvironment !== status.environment
  return (
    <SectionPanel
      title="Last copied"
      actions={
        status.connected && can('manage', FREEAGENT_SUBJECT) ? (
          <button
            type="button"
            className="btn btn-ghost btn-sm"
            disabled={sync.isPending || sync.isSuccess}
            onClick={() => sync.mutate()}
          >
            {sync.isSuccess ? 'Sync requested' : 'Sync now'}
          </button>
        ) : undefined
      }
    >
      <p className="text-sm" title={formatDateTime(status.lastSyncAt)}>
        {status.lastSyncAt
          ? `${timeAgo(status.lastSyncAt)}: ${n(counts.transactions, 'transaction')} (${counts.unexplained} unexplained), ${n(counts.invoices, 'invoice')} and ${n(counts.bills, 'bill')}`
          : 'Nothing copied yet. The first copy starts by itself and can take a few minutes.'}
      </p>
      {stopped && (
        <div role="alert" className="alert alert-warning mt-3 text-sm">
          <span>{stopped}</span>
        </div>
      )}
      {moved && (
        <div role="alert" className="alert alert-warning mt-3 text-sm">
          <span>
            This connection is to FreeAgent's {status.connectionEnvironment}, and this app now
            connects to its {status.environment}. Reconnect in <ConnectionSettings /> to switch.
          </span>
        </div>
      )}
      {status.lastError && (
        <div role="alert" className="alert alert-error mt-3 text-sm">
          <span>
            The last try failed {timeAgo(status.lastErrorAt)}: {status.lastError}
          </span>
        </div>
      )}
    </SectionPanel>
  )
}

function UnexplainedTransactions() {
  const [page, setPage] = useState(1)
  const list = useFreeAgentTransactions({ unexplained: 'true', page, pageSize: 25 })
  return (
    <SectionPanel title="Unexplained transactions" flush>
      {list.isPending ? (
        <div className="p-4">
          <SkeletonRows rows={5} />
        </div>
      ) : list.isError || !list.data ? (
        <p className="p-4 text-sm text-error">The transactions could not be loaded.</p>
      ) : list.data.items.length === 0 ? (
        <p className="p-4 text-sm opacity-70">Everything is explained.</p>
      ) : (
        <>
          <div className="overflow-x-auto">
            <table className="table table-sm">
              <thead>
                <tr>
                  <th>Date</th>
                  <th>Description</th>
                  <th>Account</th>
                  <th className="text-right">Amount</th>
                  <th className="text-right">Unexplained</th>
                </tr>
              </thead>
              <tbody>
                {list.data.items.map(t => (
                  <tr key={t.id}>
                    <td className="whitespace-nowrap">{t.datedOn}</td>
                    <td className="max-w-md truncate">{t.description ?? '—'}</td>
                    <td>{t.bankAccountName ?? '—'}</td>
                    <td className="text-right">
                      <Money value={t.amount} />
                    </td>
                    <td className="text-right">
                      <Money value={t.unexplainedAmount} />
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
          <PaginationControls
            className="p-3"
            pagination={list.data.pagination}
            onPageChange={setPage}
          />
        </>
      )}
    </SectionPanel>
  )
}

function RecentInvoices() {
  const [page, setPage] = useState(1)
  const [overdue, setOverdue] = useState(false)
  const list = useFreeAgentInvoices({ page, pageSize: 25, ...(overdue && { overdue: 'true' }) })
  return (
    <SectionPanel
      title="Invoices"
      flush
      actions={
        <label className="label cursor-pointer gap-2 text-sm">
          <input
            type="checkbox"
            className="toggle toggle-sm"
            checked={overdue}
            onChange={e => {
              setOverdue(e.target.checked)
              setPage(1)
            }}
          />
          Overdue only
        </label>
      }
    >
      {list.isPending ? (
        <div className="p-4">
          <SkeletonRows rows={5} />
        </div>
      ) : list.isError || !list.data ? (
        <p className="p-4 text-sm text-error">The invoices could not be loaded.</p>
      ) : list.data.items.length === 0 ? (
        <p className="p-4 text-sm opacity-70">
          {overdue ? 'Nothing is overdue.' : 'No invoices yet.'}
        </p>
      ) : (
        <>
          <div className="overflow-x-auto">
            <table className="table table-sm">
              <thead>
                <tr>
                  <th>Reference</th>
                  <th>Client</th>
                  <th>Dated</th>
                  <th>Due</th>
                  <th>Status</th>
                  <th className="text-right">Total</th>
                  <th className="text-right">Still due</th>
                </tr>
              </thead>
              <tbody>
                {list.data.items.map(i => (
                  <tr key={i.id}>
                    <td>{i.reference ?? '—'}</td>
                    <td>{i.contactName ?? '—'}</td>
                    <td className="whitespace-nowrap">{i.datedOn ?? '—'}</td>
                    <td className="whitespace-nowrap">{i.dueOn ?? '—'}</td>
                    <td>
                      <span
                        className={`badge badge-sm ${i.overdue ? 'badge-error' : 'badge-ghost'}`}
                      >
                        {i.overdue ? 'Overdue' : (i.status ?? '—')}
                      </span>
                    </td>
                    <td className="text-right">
                      <Money value={i.totalValue} currency={i.currency} />
                    </td>
                    <td className="text-right">
                      <Money value={i.dueValue} currency={i.currency} />
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
          <PaginationControls
            className="p-3"
            pagination={list.data.pagination}
            onPageChange={setPage}
          />
        </>
      )}
    </SectionPanel>
  )
}
