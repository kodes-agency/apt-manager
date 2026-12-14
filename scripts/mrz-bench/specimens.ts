// The photos the benchmark reads. Every image is an official public specimen (sample) document, never a real
// person's: each carries a "MUSTER" or "ОБРАЗЕЦ" mark or placeholder numbers, and the names are the ministries' own
// sample holders. Real document photos never enter the repository. The three Bulgarian images are from the Ministry
// of Interior (public domain), the German one is the Federal Printing Office's sample card; all are on Wikimedia
// Commons (sources: docs/research/mrz-esti.md section 3). Do not add an image whose source is not a sample.
import type { Expected } from './score'

const DIR = 'test/fixtures/specimens'

export interface Specimen {
  readonly pageTop?: number
  readonly sha256?: string
  readonly name: string
  readonly passport?: boolean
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
      format: 'TD1',
      firstName: 'SLAVINA GEORGIEVA',
      birthDate: '950801',
      expirationDate: '340617',
      nationality: 'BGR',
      issuingState: 'BGR',
      documentCode: 'ID',
      sex: 'female',
      personalNumber: '9508010133',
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
      format: 'TD1',
      firstName: 'MARITSA RADNEVA',
      birthDate: '850801',
      expirationDate: '190801',
      nationality: 'BGR',
      issuingState: 'BGR',
      documentCode: 'ID',
      sex: 'female',
      personalNumber: '8508010133',
      lastName: 'IVANOVA',
      issueDate: '2009-08-01',
    },
  },
  {
    // File:Bulgaria_passport_data_page_sample.jpg, marked ОБРАЗЕЦ, number 300000000.
    name: 'BG passport 2010',
    passport: true,
    path: `${DIR}/bg-passport-2010-data-page.jpg`,
    expected: {
      documentNumber: '300000000',
      format: 'TD3',
      firstName: 'MARITSA RADNEVA',
      birthDate: '850801',
      expirationDate: '150320',
      nationality: 'BGR',
      issuingState: 'BGR',
      documentCode: 'P',
      sex: 'female',
      personalNumber: '8508010133',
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
      format: 'TD1',
      firstName: 'ERIKA',
      birthDate: '640812',
      expirationDate: '201031',
      nationality: 'D',
      issuingState: 'D',
      documentCode: 'ID',
      sex: 'nonspecified',
      personalNumber: null,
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

/** A steady camera frame under the guide, in video pixels. */
export interface LiveVariant extends Variant {
  readonly stillWidth?: number
  readonly frameWidth: number
  readonly ratio: number
}

export function liveVariants(passport: boolean): LiveVariant[] {
  const cases: readonly [number, number, number, number][] = [
    // Frame width, share occupied by the document, rotation, blur in pixels.
    [480, 0.86, 0, 0.8],
    [720, 0.8, 4, 1.4],
    [400, 0.73, 0, 0.5],
    [900, 0.7, -6, 1.65],
    [1080, 0.85, 180, 2],
    [720, 0.99, 0, 0.4],
    [640, 0.65, 2, 1.15],
    [1280, 0.92, 12, 1],
    [720, 0.82, 0, 1.6],
    [540, 0.9, -3, 1.1],
  ]
  return cases.map(([frameWidth, scale, angleDeg, blurPx]) => ({
    name: `${frameWidth}px, ${scale * 100}%, ${angleDeg}°, blur ${blurPx}`,
    frameWidth,
    scale,
    angleDeg,
    blurPx,
    ratio: passport ? 1.42 : 1.586,
  }))
}
