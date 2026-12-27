/**
 * A report IS an agent run of `issue-reports`, so these hooks are thin wrappers over the kit's
 * agent-run routes, parsed with the app's agent contracts (`useAgentContracts()`: every unit's
 * agent keys, `issue-reports` among them). A conversation in progress is polled while
 * the agent is thinking (queued / running) and left alone while it waits on the person.
 */

import { paginatedResponse } from '@rocketflare/kit-contracts/plugins/api'
import type { AgentRunWithEvents } from '@rocketflare/kit-contracts/registry/agents'
import { api, useAgentContracts } from '@rocketflare/kit-sdk/ui-kit'
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import {
  ISSUE_REPORTS_AGENT_KEY,
  ISSUE_REPORTS_API_ROOT,
  type IssueReportInput,
  type IssueReportsRepository,
  issueReportsRepositorySchema,
  issueReportsStatusSchema,
} from '../../contracts/index'
import { issueReportsKeys } from '../query-keys'

const RUNS = '/api/agents/runs'

/** While the agent is working the answer is seconds away; while it waits, nothing changes. */
const POLL_MS = 1_500

export function useIssueReportsStatus() {
  return useQuery({
    queryKey: issueReportsKeys.status,
    queryFn: () =>
      api.get(`${ISSUE_REPORTS_API_ROOT}/status`, { schema: issueReportsStatusSchema }),
    staleTime: 5 * 60_000,
  })
}

export function useMyIssueReports(page = 1) {
  const { agentRunSchema } = useAgentContracts()
  return useQuery({
    queryKey: issueReportsKeys.list(page),
    queryFn: () =>
      api.get(`${RUNS}?agentKey=${ISSUE_REPORTS_AGENT_KEY}&page=${page}&pageSize=20`, {
        schema: paginatedResponse(agentRunSchema),
      }),
  })
}

const isThinking = (run: AgentRunWithEvents | undefined) =>
  run?.status === 'queued' || run?.status === 'running'

export function useIssueReport(runId: string) {
  const { agentRunWithEventsSchema } = useAgentContracts()
  return useQuery({
    queryKey: issueReportsKeys.detail(runId),
    queryFn: () => api.get(`${RUNS}/${runId}`, { schema: agentRunWithEventsSchema }),
    refetchInterval: query => (isThinking(query.state.data) ? POLL_MS : false),
  })
}

function useInvalidate() {
  const queryClient = useQueryClient()
  return () => queryClient.invalidateQueries({ queryKey: issueReportsKeys.all })
}

export function useStartIssueReport() {
  const { createAgentRunResponseSchema } = useAgentContracts()
  const invalidate = useInvalidate()
  return useMutation({
    mutationFn: (input: IssueReportInput) =>
      api.post(
        RUNS,
        { agentKey: ISSUE_REPORTS_AGENT_KEY, input },
        { schema: createAgentRunResponseSchema }
      ),
    onSuccess: invalidate,
  })
}

/** Answer the pending ask: `{ text }` for a question, `{ value }` for the draft review. */
export function useAnswerIssueReport(runId: string) {
  const invalidate = useInvalidate()
  return useMutation({
    mutationFn: (answer: { interruptId: string; payload: { text: string } | { value: string } }) =>
      api.post(`${RUNS}/${runId}/interrupts/${answer.interruptId}`, {
        status: 'resolved',
        payload: answer.payload,
      }),
    onSuccess: invalidate,
  })
}

export function useDiscardIssueReport(runId: string) {
  const invalidate = useInvalidate()
  return useMutation({
    mutationFn: () => api.post(`${RUNS}/${runId}/cancel`),
    onSuccess: invalidate,
  })
}

const REPOSITORY = `${ISSUE_REPORTS_API_ROOT}/repository`

/** Where the organisation's reports go: for whoever may choose it, so `enabled` is their ability. */
export function useIssueReportsRepository(enabled: boolean) {
  return useQuery({
    queryKey: issueReportsKeys.repository,
    queryFn: () => api.get(REPOSITORY, { schema: issueReportsRepositorySchema }),
    enabled,
    // The nudge says when a check is done; this is for a socket that is not there.
    refetchInterval: query => {
      const check = query.state.data?.check
      return check && check.problem === null ? POLL_MS : false
    },
  })
}

function useRepositoryChange<Input>(mutationFn: (input: Input) => Promise<IssueReportsRepository>) {
  const queryClient = useQueryClient()
  return useMutation({
    mutationFn,
    onSuccess: async repository => {
      queryClient.setQueryData(issueReportsKeys.repository, repository)
      await queryClient.invalidateQueries({ queryKey: issueReportsKeys.status })
    },
  })
}

/** Ask for a repository to be checked, and used once GitHub says it can be. */
export const useChooseRepository = () =>
  useRepositoryChange((repository: string) =>
    api.put(REPOSITORY, { repository }, { schema: issueReportsRepositorySchema })
  )

export const useClearRepository = () =>
  useRepositoryChange((_: undefined) =>
    api.delete(REPOSITORY, { schema: issueReportsRepositorySchema })
  )
