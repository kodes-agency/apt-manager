// The photos the benchmark reads. Every image is an official public specimen (sample) document, never a real
// person's: each carries a "MUSTER" or "ОБРАЗЕЦ" mark or placeholder numbers, and the names are the ministries' own
// sample holders. Real document photos never enter the repository. The three Bulgarian images are from the Ministry
// of Interior (public domain), the German one is the Federal Printing Office's sample card; all are on Wikimedia
// Commons (sources: docs/research/mrz-esti.md section 3). Do not add an image whose source is not a sample.
import type { Expected } from './score'

const DIR = 'test/fixtures/specimens'

export interface Specimen {
  readonly name: string
  readonly path: string
  readonly expected: Expected
}

export const SPECIMENS: readonly Specimen[] = [
  {
    // File:Bulgarian_Identity_card_-_back_(2024).png, number AA0000000.
    name: 'BG ID 2024',
    path: `${DIR}/bg-id-2024-back.jpg`,
    expected: {
      documentNumber: 'AA0000000',
      lastName: 'IVANOVA',
      issueDate: '2024-06-17',
    },
  },
  {
    // File:Bulgarian_identity_card_back.png, number 600000000.
    name: 'BG ID 2010',
    path: `${DIR}/bg-id-2010-back.png`,
    expected: {
      documentNumber: '600000000',
      lastName: 'IVANOVA',
      issueDate: '2009-08-01',
    },
  },
  {
    // File:Bulgaria_passport_data_page_sample.jpg, marked ОБРАЗЕЦ, number 300000000.
    name: 'BG passport 2010',
    path: `${DIR}/bg-passport-2010-data-page.jpg`,
    expected: {
      documentNumber: '300000000',
      lastName: 'IVANOVA',
      issueDate: '2010-03-20',
    },
  },
  {
    // File:Mustermann_Deutscher_Personalausweis_(2010)_Rückseite.jpg, marked MUSTER. A German document needs no
    // date of issue for ЕСТИ, so the app must offer none.
    name: 'DE ID 2010',
    path: `${DIR}/de-id-2010-back.jpg`,
    expected: {
      documentNumber: 'T22000129',
      lastName: 'MUSTERMANN',
      issueDate: null,
    },
  },
]

/** How a clean specimen is turned into a "phone photo": card size, tilt, blur, position, light, JPEG quality. */
export interface Variant {
  readonly name: string
  /** The card's width as a share of the frame's width. */
  readonly scale: number
  readonly angleDeg: number
  readonly blurPx: number
  readonly offsetX?: number
  readonly offsetY?: number
  readonly brightness?: number
}

/** The photo is a portrait phone frame (3024 x 4032) with the card on a cluttered table, saved as JPEG. */
export const VARIANTS: readonly Variant[] = [
  { name: 'card 60%, 3°, blur 1.2', scale: 0.6, angleDeg: 3, blurPx: 1.2 },
  {
    name: 'card 45%, -2°, blur 1.5',
    scale: 0.45,
    angleDeg: -2,
    blurPx: 1.5,
    offsetY: -0.1,
  },
  {
    name: 'card 80%, 6°, blur 0.8',
    scale: 0.8,
    angleDeg: 6,
    blurPx: 0.8,
    offsetY: 0.12,
  },
  {
    name: 'card 70%, 1°, dim 0.55',
    scale: 0.7,
    angleDeg: 1,
    blurPx: 1,
    brightness: 0.55,
  },
  {
    name: 'card 55%, -5°, off-centre, blur 2',
    scale: 0.55,
    angleDeg: -5,
    blurPx: 2,
    offsetX: 0.12,
    offsetY: 0.2,
  },
]
