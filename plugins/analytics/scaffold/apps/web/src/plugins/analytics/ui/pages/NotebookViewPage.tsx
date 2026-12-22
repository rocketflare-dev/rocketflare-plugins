/**
 * `/analytics/notebooks/:id`: one notebook, drizzle-cube's `AgenticNotebook` over the plugin's
 * agent route. Its author (or `manage Dashboard`) autosaves it (`config` / `onSave`, debounced, one
 * save in flight), renames it and chooses who may see it; anyone else it is shared with may open it
 * and ask questions, but nothing they do is saved. A prompt handed over by the list
 * (`state.notebookPrompt`) is sent once, on arrival: it is taken from the router state into this
 * render and the state is cleared at once, so a reload does not send it again.
 */

import { ShareIcon } from '@heroicons/react/24/outline'
import {
  AccessBadge,
  PageHeader,
  SectionPanel,
  SkeletonRows,
  useAuth,
  useGroups,
  useMyGroups,
  usePermissions,
  VisibilityModal,
} from '@rocketflare/kit-sdk/ui-kit'
import type { AnalyticsNotebook } from '@rocketflare/plugin-analytics/contracts'
import {
  CubeClientProvider,
  useAnalyticsNotebook,
  useAutosaveNotebook,
  useSetNotebookVisibility,
  useUpdateAnalyticsNotebook,
} from '@rocketflare/plugin-analytics/ui/public'
import { AgenticNotebook, type AgenticNotebookProps } from 'drizzle-cube/client'
import { useEffect, useRef, useState } from 'react'
import { useLocation, useNavigate, useParams } from 'react-router'
import type { NotebookHandOver } from './NotebookListPage'

export default function NotebookViewPage() {
  const { id } = useParams()
  const notebook = useAnalyticsNotebook(id)
  const location = useLocation()
  const navigate = useNavigate()
  const handed = (location.state as Partial<NotebookHandOver> | null)?.notebookPrompt
  // Taken once, on the first render: clearing the router state below must not unsend it.
  const [initialPrompt] = useState(handed)
  useEffect(() => {
    if (handed) navigate(location.pathname, { replace: true, state: null })
  }, [handed, location.pathname, navigate])

  if (notebook.isLoading) {
    return (
      <SectionPanel>
        <SkeletonRows rows={4} />
      </SectionPanel>
    )
  }
  if (notebook.isError || !notebook.data) {
    return (
      <div className="alert alert-error" role="alert">
        This notebook could not be opened. It may have been deleted, or not shared with you.
      </div>
    )
  }
  return <Notebook notebook={notebook.data} initialPrompt={initialPrompt} />
}

function Notebook({
  notebook,
  initialPrompt,
}: {
  notebook: AnalyticsNotebook
  initialPrompt: string | undefined
}) {
  const { user } = useAuth()
  const { can } = usePermissions()
  const canManage = can('manage', 'Dashboard')
  const canEdit = canManage || notebook.createdBy === user?.id
  const { schedule, flush, dirty } = useAutosaveNotebook(notebook.id)
  const rename = useUpdateAnalyticsNotebook()
  const [title, setTitle] = useState(notebook.title)
  const [shareOpen, setShareOpen] = useState(false)
  const setVisibility = useSetNotebookVisibility()
  // A dashboard manager may share with any group; an author with the groups they are in, which is
  // what the server accepts from them.
  const everyGroup = useGroups(undefined, canEdit && canManage)
  const myGroups = useMyGroups()
  const shareable = (canManage ? everyGroup.data?.items : myGroups.data?.items) ?? []
  // The config the notebook opened with: later saves are not fed back into it.
  const opened = useRef(notebook.config as unknown as AgenticNotebookProps['config'])

  const saveTitle = () => {
    const next = title.trim()
    if (!next) return setTitle(notebook.title)
    if (next !== notebook.title) rename.mutate({ id: notebook.id, title: next })
  }

  return (
    <div>
      <PageHeader
        title={notebook.title}
        description={
          canEdit
            ? dirty
              ? 'Saving…'
              : 'Saved. Changes are kept as you work.'
            : `Made by ${notebook.createdByName ?? 'someone who has left'}. You can ask questions here, but changes are not saved.`
        }
        breadcrumbs={[
          { label: 'Analytics', to: '/analytics' },
          { label: 'Notebooks', to: '/analytics/notebooks' },
          { label: notebook.title },
        ]}
        actions={
          <div className="flex items-center gap-2">
            <AccessBadge visibility={notebook.visibility} groups={notebook.groups} />
            {canEdit && (
              <>
                <input
                  className="input input-sm"
                  aria-label="Notebook title"
                  maxLength={120}
                  value={title}
                  onChange={e => setTitle(e.target.value)}
                  onBlur={saveTitle}
                  onKeyDown={e => e.key === 'Enter' && e.currentTarget.blur()}
                />
                <button
                  type="button"
                  className="btn btn-ghost btn-sm pointer-coarse:min-h-11"
                  onClick={() => setShareOpen(true)}
                >
                  <ShareIcon className="w-4 h-4" />
                  Share
                </button>
              </>
            )}
          </div>
        }
      />
      <CubeClientProvider>
        <div
          className="surface-panel !p-0 overflow-hidden"
          style={{ height: 'calc(100vh - 14rem)', minHeight: '32rem' }}
        >
          <AgenticNotebook
            agentEndpoint="/cubejs-api/v1/agent/chat"
            config={opened.current}
            initialPrompt={initialPrompt}
            onSave={
              canEdit ? config => schedule(config as unknown as Record<string, unknown>) : undefined
            }
          />
        </div>
      </CubeClientProvider>
      <FlushOnLeave flush={flush} />
      {canEdit && (
        <VisibilityModal
          open={shareOpen}
          onClose={() => setShareOpen(false)}
          name={notebook.title}
          visibility={notebook.visibility}
          groups={notebook.groups}
          available={shareable}
          isSaving={setVisibility.isPending}
          onSave={next =>
            setVisibility.mutate(
              { id: notebook.id, ...next },
              { onSuccess: () => setShareOpen(false) }
            )
          }
        />
      )}
    </div>
  )
}

/** Saves a pending edit when the page goes away; the hook also drains on unmount. */
function FlushOnLeave({ flush }: { flush: () => Promise<void> }) {
  useEffect(() => () => void flush(), [flush])
  return null
}
