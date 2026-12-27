/**
 * The two parts of the review step a person sees before anything reaches GitHub: the draft's
 * body and what leaves with it.
 */

import { MarkdownImageLink } from '@rocketflare/kit-sdk/ui-kit'
import ReactMarkdown from 'react-markdown'
import remarkGfm from 'remark-gfm'

/** Model-written Markdown: an image is a link the person can choose to open, never a request. */
export function DraftBody({ body }: { body: string }) {
  return (
    <div className="prose prose-sm max-w-none">
      <ReactMarkdown remarkPlugins={[remarkGfm]} skipHtml components={{ img: MarkdownImageLink }}>
        {body}
      </ReactMarkdown>
    </div>
  )
}

/** What leaves with the draft, said before the person chooses to send it. */
export function FilingNotice() {
  return (
    <p className="text-xs text-base-content/70">
      Logging this posts the draft above, your name, the page you were on and the whole conversation
      above to the GitHub repository named here, where anyone with access to it can read it.
    </p>
  )
}
