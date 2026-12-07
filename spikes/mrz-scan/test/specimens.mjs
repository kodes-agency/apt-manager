// Ground truth for the public-domain specimens in test/specimens (sources: docs/research/mrz-esti.md), shared by the
// e2e runs. `printedIssue` is the date of issue printed on each document; `issue` is what the review must show, worked
// out from the expiry date in the code lines: the printed date where a validity rule for the document is listed in
// src/issue-date.js, otherwise 'unknown' (the guest is asked).

const S = 'test/specimens/'

export const SPECIMENS = Object.freeze([
  Object.freeze({
    name: 'BG ID 2024', doc: 'id', path: `${S}Bulgarian_Identity_card_-_back__2024_.png`, printedIssue: '17.06.2024',
    issue: Object.freeze({ status: 'deduced', date: '17.06.2024' }),
    cyrillic: Object.freeze({ Фамилия: 'ИВАНОВА', Име: 'СЛАВИНА', Презиме: 'ГЕОРГИЕВА' }),
  }),
  Object.freeze({
    name: 'BG ID 2010', doc: 'id', path: `${S}Bulgarian_identity_card_back.png`, printedIssue: '01.08.2009',
    issue: Object.freeze({ status: 'deduced', date: '01.08.2009' }),
    cyrillic: Object.freeze({ Фамилия: 'ИВАНОВА', Име: 'МАРИЦА', Презиме: 'РАДНЕВА' }),
  }),
  Object.freeze({
    name: 'BG passport', doc: 'passport', path: `${S}Bulgaria_passport_data_page_sample.jpg`, printedIssue: '20.03.2010',
    issue: Object.freeze({ status: 'deduced', date: '20.03.2010' }),
    cyrillic: Object.freeze({ Фамилия: 'ИВАНОВА', Име: 'МАРИЦА', Презиме: 'РАДНЕВА' }),
  }),
  Object.freeze({
    name: 'DE ID 2010', doc: 'id', path: `${S}Mustermann_Deutscher_Personalausweis__2010__R_ckseite.jpg`, printedIssue: '01.11.2010',
    issue: Object.freeze({ status: 'unknown', date: '' }),
    cyrillic: null,
  }),
])

/**
 * The "Date of issue" row of the page: its outcome (data-status), the first date in it and its text.
 * @returns {Promise<{ status: string, date: string, text: string }>}
 */
export function readIssueRow(page) {
  return page.evaluate(() => {
    const cell = document.getElementById('issue-date')
    if (!cell) return { status: 'missing', date: '', text: '' }
    const date = (cell.textContent.match(/\d{2}\.\d{2}\.\d{4}/) || [''])[0]
    return { status: cell.dataset.status, date, text: cell.textContent }
  })
}

/** Does the row show the expected outcome (and date, when one was worked out)? */
export const issueMatches = (row, expected) => row.status === expected.status && row.date === expected.date
