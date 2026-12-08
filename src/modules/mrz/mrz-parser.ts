// The `mrz` package's parser, loaded on first use with import() (it stays out of the check-in page load).
import { parseMrzText } from './parse'
import type { MrzParse } from './parse'
import type { ParsedMrz } from './types'

let parserPromise: Promise<MrzParse> | null = null

function loadParser(): Promise<MrzParse> {
  if (parserPromise === null) {
    parserPromise = import('mrz').then((module) => module.parse as MrzParse)
    parserPromise.catch(() => {
      parserPromise = null
    })
  }
  return parserPromise
}

/** Load the parser ahead of the first read. */
export async function prepareMrzParser(): Promise<void> {
  await loadParser()
}

/** The best parse of the MRZ in OCR text, or null when nothing looks like one. */
export async function parseOcrText(text: string): Promise<ParsedMrz | null> {
  return parseMrzText(text, await loadParser())
}
