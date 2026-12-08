// A ready chat message for the owner to paste into the platform chat, in English and Bulgarian, each with a copy
// button. May hold the guest link or a door code: it lives only in this page's memory, never in the URL or storage.
import { useState } from 'react'
import { Button, Heading } from '#/ui'

export interface ReadyMessageProps {
  readonly title: string
  readonly messages: { readonly en: string; readonly bg: string }
  readonly url?: string
}

type Copied = 'en' | 'bg' | 'url' | null

export function ReadyMessage({ title, messages, url }: ReadyMessageProps) {
  const [copied, setCopied] = useState<Copied>(null)
  const copy = async (which: Exclude<Copied, null>, text: string) => {
    try {
      await navigator.clipboard.writeText(text)
      setCopied(which)
    } catch {
      setCopied(null)
    }
  }
  return (
    <div className="ready">
      <Heading level={3} size="sm">
        {title}
      </Heading>
      {url ? (
        <p className="ready__url">
          <span className="ready__lang">Link</span>
          <code>{url}</code>
          <Button
            size="sm"
            variant="quiet"
            icon="copy"
            onClick={() => copy('url', url)}
          >
            {copied === 'url' ? 'Copied' : 'Copy link'}
          </Button>
        </p>
      ) : null}
      {(['en', 'bg'] as const).map((lang) => (
        <figure key={lang} className="ready__message">
          <figcaption className="ready__lang">
            {lang === 'en' ? 'English' : 'Bulgarian'}
          </figcaption>
          <p className="ready__text" lang={lang}>
            {messages[lang]}
          </p>
          <Button
            size="sm"
            variant="secondary"
            icon="copy"
            onClick={() => copy(lang, messages[lang])}
          >
            {copied === lang
              ? 'Copied'
              : `Copy ${lang === 'en' ? 'English' : 'Bulgarian'}`}
          </Button>
        </figure>
      ))}
      <p className="ui-visually-hidden" role="status">
        {copied ? 'Copied to the clipboard.' : ''}
      </p>
    </div>
  )
}
