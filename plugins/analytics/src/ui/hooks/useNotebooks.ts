/**
 * Agentic notebooks (`/api/analytics/notebooks`): the saved notebooks this reader may see (their
 * own, and those shared with them). The author (or an admin) renames, autosaves, shares and
 * deletes — the server decides, the page only hides what would be refused. `useAutosaveNotebook` keeps ONE save in flight, and the
 * notebook is clean only when what was saved is what the notebook holds NOW, so a keystroke made
 * during a save is never dropped.
 */

import type { SetVisibilityRequest } from '@rocketflare/kit-contracts/org/groups'
import { api } from '@rocketflare/kit-sdk/ui-kit'
import { queryOptions, useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { useCallback, useEffect, useRef, useState } from 'react'
import {
  type AnalyticsNotebook,
  analyticsNotebookListResponseSchema,
  analyticsNotebookSchema,
  type CreateAnalyticsNotebookRequest,
} from '../../contracts/index'
import { analyticsKeys } from '../query-keys'

/** The first words of a prompt, as the title of the notebook it starts. Pure. */
export function notebookTitleFromPrompt(prompt: string, max = 60): string {
  const text = prompt.replace(/\s+/g, ' ').trim()
  if (text.length <= max) return text
  const cut = text.slice(0, max)
  const space = cut.lastIndexOf(' ')
  return `${(space > max / 2 ? cut.slice(0, space) : cut).trimEnd()}…`
}

export const NOTEBOOK_AUTOSAVE_MS = 1500

export function analyticsNotebooksQueryOptions() {
  return queryOptions({
    queryKey: analyticsKeys.notebooks.list,
    queryFn: () =>
      api.get('/api/analytics/notebooks', { schema: analyticsNotebookListResponseSchema }),
    select: data => data.items,
  })
}

export function useAnalyticsNotebooks() {
  return useQuery(analyticsNotebooksQueryOptions())
}

export function useAnalyticsNotebook(id: string | undefined) {
  return useQuery({
    queryKey: analyticsKeys.notebooks.detail(id ?? ''),
    queryFn: () =>
      api.get(`/api/analytics/notebooks/${encodeURIComponent(id ?? '')}`, {
        schema: analyticsNotebookSchema,
      }),
    enabled: Boolean(id),
    // The page owns the notebook while it is open: a refetch must not replace what is on screen.
    staleTime: Number.POSITIVE_INFINITY,
  })
}

export function useCreateAnalyticsNotebook() {
  const queryClient = useQueryClient()
  return useMutation({
    mutationFn: (body: CreateAnalyticsNotebookRequest) =>
      api.post<AnalyticsNotebook>('/api/analytics/notebooks', body, {
        schema: analyticsNotebookSchema,
      }),
    onSuccess: notebook => {
      queryClient.setQueryData(analyticsKeys.notebooks.detail(notebook.id), notebook)
      return queryClient.invalidateQueries({ queryKey: analyticsKeys.notebooks.list })
    },
  })
}

export function useUpdateAnalyticsNotebook() {
  const queryClient = useQueryClient()
  return useMutation({
    mutationFn: ({
      id,
      ...patch
    }: { id: string } & { title?: string; config?: Record<string, unknown> }) =>
      api.patch<AnalyticsNotebook>(`/api/analytics/notebooks/${encodeURIComponent(id)}`, patch, {
        schema: analyticsNotebookSchema,
      }),
    onSuccess: () => queryClient.invalidateQueries({ queryKey: analyticsKeys.notebooks.list }),
  })
}

export function useDeleteAnalyticsNotebook() {
  const queryClient = useQueryClient()
  return useMutation({
    mutationFn: (id: string) => api.delete(`/api/analytics/notebooks/${encodeURIComponent(id)}`),
    onSuccess: (_data, id) => {
      queryClient.removeQueries({ queryKey: analyticsKeys.notebooks.detail(id) })
      return queryClient.invalidateQueries({ queryKey: analyticsKeys.notebooks.list })
    },
  })
}

export function useSetNotebookVisibility() {
  const queryClient = useQueryClient()
  return useMutation({
    mutationFn: ({ id, ...body }: { id: string } & SetVisibilityRequest) =>
      api.put<AnalyticsNotebook>(
        `/api/analytics/notebooks/${encodeURIComponent(id)}/visibility`,
        body,
        { schema: analyticsNotebookSchema }
      ),
    onSuccess: notebook => {
      queryClient.setQueryData(analyticsKeys.notebooks.detail(notebook.id), notebook)
      return queryClient.invalidateQueries({ queryKey: analyticsKeys.notebooks.list })
    },
  })
}

/**
 * Debounced autosave of a notebook's config. `schedule(config)` (re)starts the timer, `flush()`
 * saves a pending config now (and on unmount). Never two saves at once: a change made while one is
 * in flight is saved right after it, and `dirty` stays true until nothing newer is waiting.
 */
export function useAutosaveNotebook(id: string, delayMs = NOTEBOOK_AUTOSAVE_MS) {
  const { mutateAsync, isPending, error } = useUpdateAnalyticsNotebook()
  const timer = useRef<ReturnType<typeof setTimeout> | null>(null)
  const pending = useRef<Record<string, unknown> | null>(null)
  const inFlight = useRef<Promise<void> | null>(null)
  const [dirty, setDirty] = useState(false)

  const drain = useCallback((): Promise<void> => {
    if (inFlight.current) return inFlight.current
    const run = (async () => {
      try {
        while (pending.current) {
          const config = pending.current
          pending.current = null
          try {
            await mutateAsync({ id, config })
          } catch {
            // Toasted by the client; keep the config so the next change (or flush) retries it.
            pending.current ??= config
            return
          }
        }
        setDirty(false)
      } finally {
        inFlight.current = null
      }
    })()
    inFlight.current = run
    return run
  }, [id, mutateAsync])

  const flush = useCallback(() => {
    if (timer.current) clearTimeout(timer.current)
    timer.current = null
    return pending.current || inFlight.current ? drain() : Promise.resolve()
  }, [drain])

  const schedule = useCallback(
    (config: Record<string, unknown>) => {
      pending.current = config
      setDirty(true)
      if (timer.current) clearTimeout(timer.current)
      timer.current = setTimeout(() => {
        timer.current = null
        void drain()
      }, delayMs)
    },
    [delayMs, drain]
  )

  // Leaving with a pending edit: save it rather than lose it.
  useEffect(
    () => () => {
      if (timer.current) clearTimeout(timer.current)
      if (pending.current) void drain()
    },
    [drain]
  )

  return { schedule, flush, dirty, isSaving: isPending, error }
}
