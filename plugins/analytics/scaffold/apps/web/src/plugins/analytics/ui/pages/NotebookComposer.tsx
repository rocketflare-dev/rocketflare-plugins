/**
 * The notebooks page's big composer, in the look of the kit's Home "Ask anything" box (the same
 * textarea, send button and suggestion chips): Enter, or the send button, hands the prompt to `onAsk`.
 * Shift+Enter is a new line; an empty draft cannot be sent; `busy` locks it while the notebook is
 * being made.
 */

import { ArrowUpIcon, SparklesIcon } from '@heroicons/react/24/outline'
import { type FormEvent, type KeyboardEvent, useState } from 'react'

export const NOTEBOOK_COMPOSER_PLACEHOLDER =
  "Ask a question about the organisation's data, and a notebook is made for it"

/**
 * Questions the plugin's own cubes (members, people, activity) can always answer, whatever else
 * the app installs. An app with cubes of its own replaces them with questions about its data.
 */
export const NOTEBOOK_SUGGESTIONS = [
  'How many members joined each month?',
  'What happened in the organisation this week?',
  'Which roles hold the most members?',
] as const

export function NotebookComposer({
  onAsk,
  busy,
}: {
  onAsk: (prompt: string) => void
  busy: boolean
}) {
  const [draft, setDraft] = useState('')
  const ask = (message: string) => {
    const prompt = message.trim()
    if (!prompt || busy) return
    onAsk(prompt)
  }
  const submit = (e?: FormEvent) => {
    e?.preventDefault()
    ask(draft)
  }
  const onKeyDown = (e: KeyboardEvent<HTMLTextAreaElement>) => {
    if (e.key === 'Enter' && !e.shiftKey && !e.nativeEvent.isComposing) {
      e.preventDefault()
      submit()
    }
  }
  return (
    <section aria-labelledby="notebook-composer-title" className="surface-panel">
      <h2 id="notebook-composer-title" className="text-lg font-semibold mb-3">
        What do you want to find out?
      </h2>
      <form onSubmit={submit} className="relative">
        <textarea
          id="notebook-composer"
          aria-labelledby="notebook-composer-title"
          rows={3}
          className="textarea w-full text-base leading-7 resize-none field-sizing-content min-h-28 max-h-60 pr-16 pb-14 bg-[color:var(--surface-inset)]"
          placeholder={NOTEBOOK_COMPOSER_PLACEHOLDER}
          value={draft}
          onChange={e => setDraft(e.target.value)}
          onKeyDown={onKeyDown}
          disabled={busy}
        />
        <button
          type="submit"
          className="btn btn-primary btn-circle absolute right-3 bottom-3"
          aria-label="Start notebook"
          disabled={busy || draft.trim().length === 0}
        >
          {busy ? (
            <span className="loading loading-spinner loading-sm" />
          ) : (
            <ArrowUpIcon className="w-5 h-5" />
          )}
        </button>
      </form>
      <div className="mt-4 flex flex-wrap items-center gap-2">
        <span className="text-sm text-muted">Try</span>
        <ul className="contents" aria-label="Suggestions">
          {NOTEBOOK_SUGGESTIONS.map(prompt => (
            <li key={prompt} className="min-w-0 max-w-full">
              <button
                type="button"
                className="btn btn-sm btn-outline rounded-full font-normal gap-1.5 max-w-full"
                onClick={() => ask(prompt)}
                disabled={busy}
              >
                <SparklesIcon className="w-4 h-4 shrink-0 text-[color:var(--color-primary)]" />
                <span className="truncate min-w-0">{prompt}</span>
              </button>
            </li>
          ))}
        </ul>
      </div>
    </section>
  )
}
