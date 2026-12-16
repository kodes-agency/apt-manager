import { createContext } from 'react'
import type { GuideBlockContent } from '#/modules/guides'

/** In-memory only. A preview never publishes a block or creates a guest link. */
export interface BlockDraft {
  readonly id: string | null
  readonly content: GuideBlockContent | null
}
export const EditorContext = createContext<{
  readonly showPreview: () => void
  readonly displayDraft: (draft: BlockDraft | null) => void
  readonly published: boolean
  readonly arrival: 'arrival' | 'door' | null
  readonly featuredBlock: string | null
} | null>(null)
