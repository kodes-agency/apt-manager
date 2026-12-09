// The radio group's id: the error summary of a form links to a field by id, and for a radio group that link must
// land on the first radio (GST-3).
import { createElement } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { describe, expect, test } from 'vitest'
import { RadioGroup } from './RadioGroup'

const OPTIONS = [
  { value: 'M', label: 'Male' },
  { value: 'F', label: 'Female' },
]

function inputIds(markup: string): readonly string[] {
  return [...markup.matchAll(/<input[^>]*\bid="([^"]+)"/g)].map(([, id]) => id)
}

describe('RadioGroup', () => {
  test('an id goes on the first radio, so a link to the field can focus it', () => {
    const markup = renderToStaticMarkup(
      createElement(RadioGroup, {
        id: 'guest-lead-sex',
        name: 'sex',
        label: 'Sex',
        options: OPTIONS,
      }),
    )
    const ids = inputIds(markup)
    expect(ids[0]).toBe('guest-lead-sex')
    expect(ids).toHaveLength(2)
    expect(new Set(ids).size).toBe(2)
    expect(markup).toContain('for="guest-lead-sex"')
  })

  test('without an id, every radio still gets its own', () => {
    const ids = inputIds(
      renderToStaticMarkup(
        createElement(RadioGroup, {
          name: 'sex',
          label: 'Sex',
          options: OPTIONS,
        }),
      ),
    )
    expect(ids).toHaveLength(2)
    expect(new Set(ids).size).toBe(2)
  })

  test('an error marks the group, not each radio (ARIA has no aria-invalid on a radio)', () => {
    const markup = renderToStaticMarkup(
      createElement(RadioGroup, {
        name: 'sex',
        label: 'Sex',
        options: OPTIONS,
        error: 'Choose one',
      }),
    )
    expect(markup).toMatch(
      /<fieldset[^>]*role="radiogroup"[^>]*aria-invalid="true"/,
    )
    expect(markup).not.toMatch(/<input[^>]*aria-invalid/)
  })

  test('the group is named by its legend', () => {
    const markup = renderToStaticMarkup(
      createElement(RadioGroup, {
        name: 'sex',
        label: 'Sex',
        options: OPTIONS,
      }),
    )
    const labelledBy = /<fieldset[^>]*aria-labelledby="([^"]+)"/.exec(
      markup,
    )?.[1]
    expect(markup).toContain(`<legend id="${labelledBy}"`)
    expect(markup).not.toMatch(/aria-invalid/)
  })
})
