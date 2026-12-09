import { describe, expect, test } from 'vitest'
import { changedCard } from './card-change'
import { cardWith } from './form-model'

describe('changedCard', () => {
  test('sets the field that changed', () => {
    const changed = changedCard(cardWith({}), 'firstName', 'Test', null)
    expect(changed.values.firstName).toBe('Test')
    expect(changed.suggestedCountry).toBeNull()
  })

  test('suggests the citizenship as the issuing country once a document type is chosen', () => {
    const card = cardWith({ citizenship: 'DE' })
    const changed = changedCard(card, 'documentType', 'ICA', null)
    expect(changed.values).toMatchObject({
      documentType: 'ICA',
      documentCountry: 'DE',
    })
    expect(changed.suggestedCountry).toBe('DE')
  })

  test('never overwrites an issuing country already chosen', () => {
    const card = cardWith({ citizenship: 'DE', documentCountry: 'AT' })
    const changed = changedCard(card, 'documentType', 'PAS', null)
    expect(changed.values.documentCountry).toBe('AT')
    expect(changed.suggestedCountry).toBeNull()
  })

  test('suggests nothing before the citizenship is known', () => {
    const changed = changedCard(cardWith({}), 'documentType', 'PAS', null)
    expect(changed.values.documentCountry).toBe('')
  })

  test('takes the suggested country away when the type is cleared again', () => {
    const card = cardWith({
      citizenship: 'DE',
      documentType: 'ICA',
      documentCountry: 'DE',
    })
    const changed = changedCard(card, 'documentType', '', 'DE')
    expect(changed.values).toMatchObject({
      documentType: '',
      documentCountry: '',
    })
    expect(changed.suggestedCountry).toBeNull()
  })

  test('keeps a country the guest chose themselves when the type is cleared', () => {
    const card = cardWith({
      citizenship: 'DE',
      documentType: 'ICA',
      documentCountry: 'DE',
    })
    const chosen = changedCard(card, 'documentCountry', 'DE', 'DE')
    expect(chosen.suggestedCountry).toBeNull()
    const cleared = changedCard(
      chosen.values,
      'documentType',
      '',
      chosen.suggestedCountry,
    )
    expect(cleared.values.documentCountry).toBe('DE')
  })
})
