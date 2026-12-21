/**
 * `/analytics/notebooks`: the agentic notebooks this reader may see, parent of
 * `/analytics/notebooks/:id` the way `/analytics` is of a dashboard. It opens on a large composer:
 * typing a question and sending it makes a notebook named after the question and opens it with the
 * question already on its way (`state.notebookPrompt`, read once by the notebook page). Below, the
 * saved notebooks: title, who made it, who can see it, last changed, open and delete (its author,
 * or `manage Dashboard`). A new notebook is its author's alone until they share it.
 * No drizzle-cube code here: the library loads only with the notebook itself.
 */

import { BookOpenIcon, TrashIcon } from '@heroicons/react/24/outline'
import {
  AccessBadge,
  ConfirmModal,
  EmptyState,
  PageHeader,
  SectionPanel,
  SkeletonRows,
  timeAgo,
  useAuth,
  usePermissions,
} from '@rocketflare/kit-sdk/ui-kit'
import type { AnalyticsNotebookSummary } from '@rocketflare/plugin-analytics/contracts'
import {
  notebookTitleFromPrompt,
  useAnalyticsNotebooks,
  useCreateAnalyticsNotebook,
  useDeleteAnalyticsNotebook,
} from '@rocketflare/plugin-analytics/ui/public-light'
import { useState } from 'react'
import { Link, useNavigate } from 'react-router'
import { NotebookComposer } from './NotebookComposer'

/** What the list hands the notebook page through the router, never the URL: it is read once. */
export interface NotebookHandOver {
  notebookPrompt: string
}

export default function NotebookListPage() {
  const navigate = useNavigate()
  const { user } = useAuth()
  const { can } = usePermissions()
  const canManage = can('manage', 'Dashboard')
  const notebooks = useAnalyticsNotebooks()
  const create = useCreateAnalyticsNotebook()
  const remove = useDeleteAnalyticsNotebook()
  const [toDelete, setToDelete] = useState<AnalyticsNotebookSummary | null>(null)

  const start = (prompt: string) =>
    create.mutate(
      { title: notebookTitleFromPrompt(prompt) },
      {
        onSuccess: nb =>
          navigate(`/analytics/notebooks/${nb.id}`, {
            state: { notebookPrompt: prompt } satisfies NotebookHandOver,
          }),
      }
    )

  return (
    <div className="max-w-6xl">
      <PageHeader
        title="Notebooks"
        description="Ask questions of the organisation's data and keep the answers. A notebook is yours until you share it."
        breadcrumbs={[{ label: 'Analytics', to: '/analytics' }, { label: 'Notebooks' }]}
      />
      <div className="mb-6">
        <NotebookComposer onAsk={start} busy={create.isPending} />
      </div>

      {notebooks.isLoading ? (
        <SectionPanel>
          <SkeletonRows rows={3} />
        </SectionPanel>
      ) : notebooks.isError ? (
        <div className="alert alert-error" role="alert">
          Failed to load notebooks: {notebooks.error.message}
        </div>
      ) : (notebooks.data?.length ?? 0) === 0 ? (
        <EmptyState
          icon={BookOpenIcon}
          message="No notebooks yet"
          description="Ask a question above and the first one is made for you."
        />
      ) : (
        <SectionPanel title="Saved notebooks">
          <ul className="divide-y divide-[color:var(--border-subtle)]" aria-label="Notebooks">
            {notebooks.data?.map(nb => (
              <li key={nb.id} className="flex items-center gap-3 py-3" data-testid="notebook-row">
                <BookOpenIcon className="w-5 h-5 text-muted shrink-0" />
                <Link to={`/analytics/notebooks/${nb.id}`} className="min-w-0 flex-1">
                  <span className="block text-sm font-semibold truncate">{nb.title}</span>
                  <span className="block text-xs text-muted">
                    {nb.createdByName ?? 'Someone who has left'} · updated {timeAgo(nb.updatedAt)}
                  </span>
                </Link>
                <AccessBadge visibility={nb.visibility} groups={nb.groups} />
                {(canManage || nb.createdBy === user?.id) && (
                  <button
                    type="button"
                    className="btn btn-ghost btn-sm btn-square pointer-coarse:min-h-11"
                    aria-label={`Delete ${nb.title}`}
                    onClick={() => setToDelete(nb)}
                  >
                    <TrashIcon className="w-4 h-4" />
                  </button>
                )}
              </li>
            ))}
          </ul>
        </SectionPanel>
      )}

      <ConfirmModal
        isOpen={toDelete !== null}
        title="Delete notebook"
        message={`"${toDelete?.title ?? ''}" and everything in it will be deleted for everyone it is shared with.`}
        confirmText="Delete"
        confirmButtonClass="btn-error"
        isLoading={remove.isPending}
        onCancel={() => setToDelete(null)}
        onConfirm={() =>
          toDelete && remove.mutate(toDelete.id, { onSuccess: () => setToDelete(null) })
        }
      />
    </div>
  )
}
