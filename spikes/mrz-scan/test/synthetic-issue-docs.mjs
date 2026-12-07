// Test-only synthetic documents for the date-of-issue read: printed fields (bilingual labels, dates with month names
// in several languages) above a valid MRZ whose expiry fits the printed issue date. They exercise formats the four
// public specimens lack. Names and numbers are made up.
import { egn, td1, td3 } from './mrz-builders.mjs'

/**
 * `verified: false` = must not come out verified; `row: false` = the citizenship does not need the issue date, so the
 * page shows no "Date of issue" row and does not read it; `personalNumber` = the foreign personal number row expected.
 * @typedef {{ name: string, format: 'TD1' | 'TD3', fields: [string, string][], mrz: string[],
 *   expected: { date: string, verified: boolean, row?: boolean, personalNumber?: string } }} IssueDoc
 */

/** @type {IssueDoc[]} */
export const ISSUE_DOCS = [
  {
    name: 'passport, "14 MAR /MARS 2019"',
    format: 'TD3',
    fields: [
      ['Surname / Nom', 'SPECIMEN'], ['Given names / Prénoms', 'ANGELA ZOE'],
      ['Date of birth / Date de naissance', '05 JUN /JUIN 80'], ['Date of issue / Date de délivrance', '14 MAR /MARS 2019'],
      ['Date of expiry / Date d\'expiration', '14 MAR /MARS 2029'], ['Authority / Autorité', 'PASSPORT OFFICE'],
    ],
    mrz: td3({ issuer: 'GBR', name: 'SPECIMEN<<ANGELA<ZOE', number: '925076473', nationality: 'GBR', birth: '800605', sex: 'F', expiry: '290314' }),
    expected: { date: '14.03.2019', verified: true },
  },
  {
    name: 'ID card, "Дата на издаване/Date of issue 23 OCT/ОКТ 2018"',
    format: 'TD1',
    fields: [
      ['Фамилия/Surname', 'ПЕТРОВ'], ['Място на раждане/Place of birth', 'ПЛОВДИВ/PLOVDIV'],
      ['Ръст/Height', '180'], ['Дата на издаване/Date of issue', '23 OCT/ОКТ 2018'],
    ],
    mrz: td1({ issuer: 'BGR', number: 'AA1234567', birth: '900215', sex: 'M', expiry: '281023', nationality: 'BGR', optional2: egn(1990, 2, 15), name: 'PETROV<<IVAN<GEORGIEV' }),
    // In this photo the located code lines fail a check digit and only a fixed band of the photo reads. Since the
    // 2026-11-22 review (L5) such a reading no longer borrows the failed band's place, so the date is looked for in
    // the whole photo and may be missed ('none'); it must never be wrong.
    expected: { date: '23.10.2018', verified: false },
  },
  {
    name: 'passport, two-digit year "14 JAN/JAN 20"',
    format: 'TD3',
    fields: [
      ['Surname', 'MODEL'], ['Given names', 'JOHN'], ['Date of birth', '02 FEB/FEV 75'],
      ['Date of issue', '14 JAN/JAN 20'], ['Authority', 'CONSULATE'],
    ],
    mrz: td3({ issuer: 'IRL', name: 'MODEL<<JOHN', number: 'PA1234567', nationality: 'IRL', birth: '750202', sex: 'M', expiry: '300113' }),
    expected: { date: '14.01.2020', verified: true },
  },
  {
    name: 'ID card, "Ausstellungsdatum/Date of issue 12 DEZ/DEC 2017"',
    format: 'TD1',
    fields: [
      ['Augenfarbe/Colour of eyes', 'BLAU'], ['Größe/Height', '172 cm'],
      ['Ausstellungsdatum/Date of issue', '12 DEZ/DEC 2017'], ['Behörde/Authority', 'STADT MUSTERHAUSEN'],
    ],
    mrz: td1({ issuer: 'D', number: 'L01X00T47', birth: '850704', sex: 'F', expiry: '271211', nationality: 'D', name: 'BEISPIEL<<ANNA' }),
    expected: { date: '12.12.2017', verified: true },
  },
  {
    name: 'passport, "Fecha de expedición 03 ABR 2021"',
    format: 'TD3',
    fields: [
      ['Apellidos/Surname', 'ESPAÑOLA ESPAÑOLA'], ['Nombre/Name', 'CARMEN'], ['Fecha de nacimiento/Date of birth', '19 AGO 1988'],
      ['Fecha de expedición/Date of issue', '03 ABR 2021'], ['Fecha de caducidad/Date of expiry', '03 ABR 2031'],
    ],
    mrz: td3({ issuer: 'ESP', name: 'ESPANOLA<ESPANOLA<<CARMEN', number: 'PAA000000', nationality: 'ESP', birth: '880819', sex: 'F', expiry: '310403' }),
    expected: { date: '03.04.2021', verified: true },
  },
  {
    name: 'ID card, "Data di rilascio 21 GIU 2022"',
    format: 'TD1',
    fields: [
      ['Luogo di nascita/Place of birth', 'ROMA (RM)'], ['Data di nascita/Date of birth', '11 LUG 1979'],
      ['Data di rilascio/Date of issue', '21 GIU 2022'], ['Statura/Height', '165'],
    ],
    mrz: td1({ issuer: 'ITA', number: 'CA00000AA', birth: '790711', sex: 'F', expiry: '320621', nationality: 'ITA', name: 'ROSSI<<BIANCA' }),
    expected: { date: '21.06.2022', verified: true },
  },
  {
    name: 'passport, "Date de délivrance 09 SEPT. 2015"',
    format: 'TD3',
    fields: [
      ['Nom/Surname', 'MARTIN'], ['Prénoms/Given names', 'CLAIRE'], ['Date de naissance/Date of birth', '30 NOV. 1966'],
      ['Date de délivrance/Date of issue', '09 SEPT. 2015'], ['Autorité/Authority', 'PREFECTURE'],
    ],
    mrz: td3({ issuer: 'FRA', name: 'MARTIN<<CLAIRE', number: '15AB12345', nationality: 'FRA', birth: '661130', sex: 'F', expiry: '250908' }),
    expected: { date: '09.09.2015', verified: true },
  },
  {
    name: 'ID card, "Date of issue 07/11/2019"',
    format: 'TD1',
    fields: [['Nationality', 'NEDERLANDSE'], ['Height', '1,85 m'], ['Date of issue', '07/11/2019'], ['Authority', 'BURG. VAN AMSTERDAM']],
    mrz: td1({ issuer: 'NLD', number: 'SPECI2019', birth: '820302', sex: 'M', expiry: '291106', nationality: 'NLD', name: 'DE BRUIJN<<WILLEKE' }),
    expected: { date: '07.11.2019', verified: true },
  },
  {
    name: 'passport whose printed issue date does not fit the expiry (must not verify)',
    format: 'TD3',
    fields: [['Surname', 'SAMPLE'], ['Given names', 'ALEX'], ['Date of issue', '15 MAY 2020'], ['Authority', 'MINISTRY']],
    mrz: td3({ issuer: 'USA', name: 'SAMPLE<<ALEX', number: '963545637', nationality: 'USA', birth: '700101', sex: 'M', expiry: '310202' }),
    expected: { date: '15.05.2020', verified: false },
  },
  {
    name: 'ID card, Cyrillic month only "05 ЮНИ 2021" (the English model cannot read it: must not verify a wrong date)',
    format: 'TD1',
    fields: [['Фамилия/Surname', 'ГЕОРГИЕВА'], ['Ръст/Height', '165'], ['Дата на издаване/Date of issue', '05 ЮНИ 2021']],
    mrz: td1({ issuer: 'BGR', number: 'AB7654321', birth: '920310', sex: 'F', expiry: '310605', nationality: 'BGR', optional2: egn(1992, 3, 10), name: 'GEORGIEVA<<MARIA' }),
    expected: { date: '05.06.2021', verified: false },
  },
  {
    name: 'refugee travel document (nationality XXB): citizenship unknown, so the issue date is still read',
    format: 'TD3',
    fields: [
      ['Surname / Nom', 'HADDAD'], ['Given names / Prénoms', 'AMIRA'], ['Date of birth / Date de naissance', '12 APR /AVR 1988'],
      ['Date of issue / Date de délivrance', '02 FEB /FEV 2021'], ['Authority / Autorité', 'IND'],
    ],
    mrz: td3({ issuer: 'NLD', name: 'HADDAD<<AMIRA', number: 'TR0457812', nationality: 'XXB', birth: '880412', sex: 'F', expiry: '310201', personal: 'ZE0005094' }),
    expected: { date: '02.02.2021', verified: true, personalNumber: 'ZE0005094' },
  },
  {
    name: 'passport of a citizenship that does not need the issue date (UKR): no row, no read',
    format: 'TD3',
    fields: [['Surname', 'KOVALENKO'], ['Given names', 'OLENA'], ['Date of issue', '22 JUL 2020'], ['Authority', '8000']],
    mrz: td3({ issuer: 'UKR', name: 'KOVALENKO<<OLENA', number: 'EK2468013', nationality: 'UKR', birth: '900722', sex: 'F', expiry: '300721' }),
    expected: { date: '', verified: false, row: false },
  },
]

// OCR-B is not installed in the test browsers. Courier New with a 1 px outline (thin strokes fade in WebKit's
// rendering after the photo blur) reads with the MRZ model in WebKit and Chromium.
const MRZ_STYLE = Object.freeze({ family: '"Courier New", Courier, monospace', stroke: 1 })

/**
 * Draw a document in the page (canvas): pale security background, labelled fields, the MRZ in a monospaced font at
 * the ICAO pitch. Returns a PNG data URL.
 * @param {import('playwright').Page} page
 * @param {IssueDoc} doc
 * @returns {Promise<string>}
 */
export function renderIssueDoc(page, doc) {
  return page.evaluate(({ format, fields, mrz, mrzStyle }) => {
    const td1 = format === 'TD1'
    const width = td1 ? 1012 : 1250
    const height = td1 ? 638 : 880
    const pitch = td1 ? 30.4 : 25.4
    const canvas = document.createElement('canvas')
    canvas.width = width
    canvas.height = height
    const ctx = canvas.getContext('2d')
    const paper = ctx.createLinearGradient(0, 0, width, height)
    paper.addColorStop(0, '#f4efe6')
    paper.addColorStop(1, '#e8eef2')
    ctx.fillStyle = paper
    ctx.fillRect(0, 0, width, height)
    ctx.strokeStyle = 'rgba(200, 120, 150, 0.25)'
    ctx.lineWidth = 1
    for (let k = 0; k < 40; k += 1) {
      ctx.beginPath()
      for (let x = 0; x <= width; x += 8) ctx.lineTo(x, 20 + k * 22 + 9 * Math.sin(x / 37 + k))
      ctx.stroke()
    }
    const left = td1 ? 40 : 330
    let y = td1 ? 60 : 90
    for (const [label, value] of fields) {
      ctx.fillStyle = '#5a5a5a'
      ctx.font = '17px Arial, Helvetica, sans-serif'
      ctx.fillText(label, left, y)
      ctx.fillStyle = '#151515'
      ctx.font = 'bold 27px Arial, Helvetica, sans-serif'
      ctx.fillText(value, left + 6, y + 31)
      y += td1 ? 70 : 78
    }
    if (!td1) {
      ctx.fillStyle = '#b9b2a8'
      ctx.fillRect(40, 90, 250, 320)
    }
    ctx.fillStyle = '#111'
    ctx.strokeStyle = '#111'
    ctx.lineWidth = mrzStyle.stroke
    ctx.font = `${td1 ? 40 : 34}px ${mrzStyle.family}`
    const lineGap = td1 ? 52 : 56
    const top = height - mrz.length * lineGap - (td1 ? 10 : 30)
    mrz.forEach((line, row) => {
      ;[...line].forEach((char, col) => {
        const x = (width - line.length * pitch) / 2 + col * pitch
        const baseline = top + row * lineGap + lineGap * 0.75
        ctx.fillText(char, x, baseline)
        ctx.strokeText(char, x, baseline)
      })
    })
    return canvas.toDataURL('image/png')
  }, { ...doc, mrzStyle: MRZ_STYLE })
}
