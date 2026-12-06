/**
 * The reader service: everything `/api/guide` does, so its routes stay thin.
 *
 * Each `…As(ctx, bundle, …)` takes the request context WHOLE, and the bundle the app's assembly
 * imports (`@/host/guide/content.generated`), and derives the reader's audience from the context
 * (`ctx.isAdmin`, the kit's admin-level check) — the client never sends it, and a route rewritten
 * in an app cannot widen it. The order inside each is the one the routes had: the index check
 * first (it enqueues `guide.sync` when the bundle or the platform model moved, and never syncs
 * inline), then the reader's own view of the bundle, then the answer. A page outside the reader's
 * audience is the same 404 as a missing one, because it is resolved through that view.
 */

import type { StreamChatOptions } from '@rocketflare/kit-sdk/chat'
import type { RequestCtx } from '@rocketflare/kit-sdk/http'
import { guideScreenContext, guideViewFor } from '../content'
import {
  type AskGuideRequest,
  GUIDE_ANSWER_EVENT,
  GUIDE_CHAT_FEATURE,
  GUIDE_MAX_TURNS,
  GUIDE_PROMPT_KEY,
  GUIDE_SEARCH_LIMIT,
  type GuideAnswer,
  type GuideBundle,
  type GuidePageResponse,
  type GuideSearchResponse,
  type GuideTocResponse,
} from '../contracts/index'
import {
  dedupeGuideCitations,
  resolveGuideCitation,
  searchedGuideCitations,
  splitGuideCitations,
} from './citations'
import { searchGuide } from './search'
import { ensureGuideIndex } from './sync'
import { searchGuideTool } from './tools'

/** The contents this reader may see, in reading order; the index state for an admin only. */
export async function getGuideTocAs(
  ctx: RequestCtx,
  bundle: GuideBundle
): Promise<GuideTocResponse> {
  const state = await ensureGuideIndex(ctx, bundle)
  const view = guideViewFor(ctx.isAdmin, bundle)
  return {
    label: bundle.config.label,
    appName: bundle.config.appName,
    parts: bundle.config.parts,
    entries: view.entries,
    index: ctx.isAdmin ? state : null,
  }
}

/** One page, resolved through the reader's OWN view: an admin page is unknown to a member. */
export async function getGuidePageAs(
  ctx: RequestCtx,
  bundle: GuideBundle,
  path: string
): Promise<GuidePageResponse> {
  await ensureGuideIndex(ctx, bundle)
  const view = guideViewFor(ctx.isAdmin, bundle)
  const page = view.pages.get(path)
  const meta = view.entries.find(e => e.path === path)
  if (!page || !meta) ctx.notFound('Unknown guide page', 'guide_page_not_found')
  return {
    path,
    title: page.frontmatter.title,
    meta,
    markdown: page.markdown,
    outline: page.outline,
    calloutLabels: bundle.config.calloutLabels,
  }
}

/** Semantic + keyword search for the reader's audience, one hit per section, no ranking internals. */
export async function searchGuideAs(
  ctx: RequestCtx,
  bundle: GuideBundle,
  q: string,
  signal?: AbortSignal
): Promise<GuideSearchResponse> {
  await ensureGuideIndex(ctx, bundle)
  const { passages, semantic } = await searchGuide(ctx, {
    query: q,
    limit: GUIDE_SEARCH_LIMIT,
    isAdmin: ctx.isAdmin,
    signal,
    view: guideViewFor(ctx.isAdmin, bundle),
  })
  return {
    semantic,
    hits: passages.map(({ text: _text, denseRank: _d, lexicalRank: _l, ...hit }) => hit),
  }
}

/**
 * "Ask the Guide": the chat turn's options for the kit's `streamChat`, which the route hands its
 * request to. The model is offered `search_guide` alone, over the reader's audience; the screen
 * hint reaches it as the page the route maps to, never as the route; the turn ends with one CUSTOM
 * `guide.answer` event carrying the resolved citations. Nothing is stored but usage and the trace.
 */
export async function askGuideAs(
  ctx: RequestCtx,
  bundle: GuideBundle,
  body: AskGuideRequest
): Promise<StreamChatOptions> {
  await ensureGuideIndex(ctx, bundle)
  const view = guideViewFor(ctx.isAdmin, bundle)
  let searches = 0
  let lexical = false
  const searched: { path: string; heading: string | null }[] = []
  return {
    promptKey: GUIDE_PROMPT_KEY,
    feature: GUIDE_CHAT_FEATURE,
    variables: { appName: bundle.config.appName, guideLabel: bundle.config.label },
    system: guideScreenContext(body.screen?.route, view, bundle),
    history: body.history,
    message: body.question,
    maxTurns: GUIDE_MAX_TURNS,
    tools: toolCtx => [
      searchGuideTool(toolCtx, {
        isAdmin: ctx.isAdmin,
        appName: bundle.config.appName,
        label: bundle.config.label,
        view,
        onSearch: (semantic, passages) => {
          searches++
          if (semantic === 'unavailable') lexical = true
          searched.push(...passages)
        },
      }),
    ],
    onFinish: async (result, { emit }) => {
      const { answer, citations } = splitGuideCitations(result.text)
      const cited = dedupeGuideCitations(citations.map(cit => resolveGuideCitation(cit, view)))
      const done: GuideAnswer = {
        answer,
        // A model that wrote no CITATIONS block: show the sections its searches returned.
        citations: cited.length > 0 ? cited : searchedGuideCitations(searched, view),
        retrieval: searches === 0 ? 'none' : lexical ? 'lexical' : 'hybrid',
      }
      await emit(GUIDE_ANSWER_EVENT, done)
    },
  }
}
