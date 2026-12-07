// Contract check of a copy's pure src/issue-date.js: fixed cases for findDateCandidates and pickIssueDate, plus a fuzz
// comparison of pickIssueDate against an independent reference written from the spec, and a count of wrong
// 'verified' dates against the simulated ground truth.
// Copied from the evaluator's eval/contract-check.mjs and updated for the 2026-11-22 review (H1): pickIssueDate now
// takes one list of dates per OCR pass; 'verified' needs two passes to read the one fitting date; one pass -> it is
// 'unverified'; a date that does not fit the expiry (or no expiry) -> 'none', never a prefilled guess.
// Usage: node test/contract-check.mjs <copyDir> [<copyDir> ...]
import path from 'node:path'
import { pathToFileURL } from 'node:url'

const TODAY = '2026-11-22'

// ---------- reference pickIssueDate (from the spec text only) ----------
const isLeap = (y) => (y % 4 === 0 && y % 100 !== 0) || y % 400 === 0
const dim = (y, m) => [31, isLeap(y) ? 29 : 28, 31, 30, 31, 30, 31, 31, 30, 31, 30, 31][m - 1]
const iso = (y, m, d) => `${y}-${String(m).padStart(2, '0')}-${String(d).padStart(2, '0')}`
const addDaysIso = (s, n) => {
  const [y, m, d] = s.split('-').map(Number)
  return new Date(Date.UTC(y, m - 1, d + n)).toISOString().slice(0, 10)
}
function fits(issueIso, expiryIso) {
  if (!expiryIso) return false
  const [y, m, d] = issueIso.split('-').map(Number)
  for (let n = 1; n <= 15; n += 1) {
    const ann = m === 2 && d === 29 && !isLeap(y + n) ? [iso(y + n, 2, 28), iso(y + n, 3, 1)] : [iso(y + n, m, d)]
    if (ann.some((a) => a === expiryIso || addDaysIso(a, -1) === expiryIso)) return true
  }
  return false
}
function refPick(reads, { birthDate, expiryDate, today }) {
  const passCount = new Map()
  for (const cands of reads) {
    const seen = new Set()
    for (const c of cands) {
      const years = c.yearDigits === 2 ? [1900 + c.year, 2000 + c.year] : [c.year]
      const readings = years.filter((y) => c.month >= 1 && c.month <= 12 && c.day >= 1 && c.day <= dim(y, c.month)).map((y) => iso(y, c.month, c.day))
      if (readings.some((r) => r === birthDate || r === expiryDate)) continue
      const q = readings.filter((r) => (!birthDate || r > birthDate) && r <= today && (!expiryDate || r < expiryDate) && fits(r, expiryDate))
      if (q.length) seen.add(q[q.length - 1])
    }
    for (const d of seen) passCount.set(d, (passCount.get(d) || 0) + 1)
  }
  const dotted = (s) => s.split('-').reverse().join('.')
  const qual = [...passCount.keys()]
  if (qual.length === 0) return { status: 'none', date: '', options: [] }
  if (qual.length === 1) return { status: passCount.get(qual[0]) >= 2 ? 'verified' : 'unverified', date: dotted(qual[0]), options: [dotted(qual[0])] }
  const most = Math.max(...passCount.values())
  return { status: 'unverified', date: null, options: qual.filter((d) => passCount.get(d) === most).map(dotted) }
}

// ---------- fixed cases ----------
const C = (day, month, year, yearDigits = 4) => ({ day, month, year, yearDigits })
const FIND_CASES = [
  ['Date of issue 14.03.2019', [C(14, 3, 2019)]],
  ['01.11.10', [C(1, 11, 10, 2)]],
  ['14/03/2019', [C(14, 3, 2019)]],
  ['14-03-2019', [C(14, 3, 2019)]],
  ['14 03 2019', [C(14, 3, 2019)]],
  ['14 MAR 2019', [C(14, 3, 2019)]],
  ['14 MAR 19', [C(14, 3, 19, 2)]],
  ['14 JAN/JAN 20', [C(14, 1, 20, 2)]],
  ['14 MAR /MARS 2010', [C(14, 3, 2010)]],
  ['05 DEC /DÉC 2018', [C(5, 12, 2018)]],
  ['02 FÉVR 2021', [C(2, 2, 2021)]],
  ['30 AOÛT 2019', [C(30, 8, 2019)]],
  ['21 JUIL 2017', [C(21, 7, 2017)]],
  ['12 MÄR 2019', [C(12, 3, 2019)]],
  ['04 DEZ 2018', [C(4, 12, 2018)]],
  ['30 OKT 2017', [C(30, 10, 2017)]],
  ['11 AGO 2021', [C(11, 8, 2021)]],
  ['09 ENE 2020', [C(9, 1, 2020)]],
  ['15 ABR 2019', [C(15, 4, 2019)]],
  ['13 GEN 2021', [C(13, 1, 2021)]],
  ['08 MAG 2019', [C(8, 5, 2019)]],
  ['18 GIU 2020', [C(18, 6, 2020)]],
  ['15 LUG 2016', [C(15, 7, 2016)]],
  ['25 DIC 2018', [C(25, 12, 2018)]],
  ['12 ОКТ 2019', [C(12, 10, 2019)]],
  ['07 МАЙ 2020', [C(7, 5, 2020)]],
  ['23 ЯНУ/JAN 2018', [C(23, 1, 2018)]],
  ['11 АВГ /AUG 2022', [C(11, 8, 2022)]],
  ['17 MAY /MAYO 2023', [C(17, 5, 2023)]],
  ['1O.O3.2Ol9', [C(10, 3, 2019)]],
  ['I4.03.20I9', [C(14, 3, 2019)]],
  ['1S.03.2019', [C(15, 3, 2019)]],
  ['0B.03.2019', [C(8, 3, 2019)]],
  ['Z0.03.2019', [C(20, 3, 2019)]],
  ['|4.03.2019', [C(14, 3, 2019)]],
  ['01.08.1985 20.03.2010', [C(1, 8, 1985), C(20, 3, 2010)]],
  ['KVARTALNA 77-12', []],
  ['Height 178', []],
  ['1000 SOFIA', []],
  ['12.13.2019', []],
  ['31.04.2019', []],
  ['29.02.2019', []],
  ['29.02.2016', [C(29, 2, 2016)]],
  ['14.03.1850', []],
  ['8403076M2903149IRL<<<<<<<<<<<<8', []],
  ['P<BGRTESTOVA<<MARIA<ELENA<<<<<<', []],
  ['SOCT 2010', []],
  ['MARS 2010', []],
  ['tel 0888 123 456', []],
  ['OO.OO.OOOO', []],
  ['SS BB ZZZZ', []],
  // 2026-11-22 review, L4
  ['Height 11 MAY 18 cm', []],
  ['11 MAY 18cm', []],
  ['14 MAR /MARS 19 HMPO', [C(14, 3, 19, 2)]],
  ['2018-05-11 12', []],
  ['2018.05.11 12', []],
  ['10. 20.03.2010', [C(20, 3, 2010)]],
]
const ctx = (birthDate, expiryDate) => ({ birthDate, expiryDate, today: TODAY })
const twice = (cands) => [cands, cands]
const once = (cands) => [cands]
const PICK_CASES = [
  ['basic', twice([C(14, 3, 2019)]), ctx('1984-03-07', '2029-03-14'), { status: 'verified', date: '14.03.2019' }],
  ['basic, one pass only', once([C(14, 3, 2019)]), ctx('1984-03-07', '2029-03-14'), { status: 'unverified', date: '14.03.2019' }],
  ['twice in one pass is one sighting', [[C(14, 3, 2019), C(14, 3, 19, 2)], []], ctx('1984-03-07', '2029-03-14'), { status: 'unverified', date: '14.03.2019' }],
  ['minus a day', twice([C(1, 11, 2010)]), ctx('1964-08-12', '2020-10-31'), { status: 'verified', date: '01.11.2010' }],
  ['two-digit year', twice([C(1, 11, 10, 2)]), ctx('1964-08-12', '2020-10-31'), { status: 'verified', date: '01.11.2010' }],
  ['two- and four-digit passes agree', [[C(1, 11, 10, 2)], [C(1, 11, 2010)]], ctx('1964-08-12', '2020-10-31'), { status: 'verified', date: '01.11.2010' }],
  ['29 Feb -> 28 Feb', twice([C(29, 2, 2016)]), ctx('1973-06-03', '2026-02-28'), { status: 'verified', date: '29.02.2016' }],
  ['29 Feb -> 1 Mar', twice([C(29, 2, 2016)]), ctx('1973-06-03', '2026-03-01'), { status: 'verified', date: '29.02.2016' }],
  ['29 Feb -> 27 Feb (28 Feb minus a day)', twice([C(29, 2, 2016)]), ctx('1973-06-03', '2026-02-27'), { status: 'verified', date: '29.02.2016' }],
  ['birth and expiry skipped', twice([C(7, 3, 1984), C(14, 3, 2029)]), ctx('1984-03-07', '2029-03-14'), { status: 'none', date: '' }],
  ['birth/expiry + issue', twice([C(7, 3, 1984), C(14, 3, 2019), C(14, 3, 2029)]), ctx('1984-03-07', '2029-03-14'), { status: 'verified', date: '14.03.2019' }],
  ['future', twice([C(14, 3, 2027)]), ctx('1984-03-07', '2037-03-14'), { status: 'none', date: '' }],
  ['before birth', twice([C(14, 3, 1980)]), ctx('1984-03-07', '1990-03-14'), { status: 'none', date: '' }],
  ['after expiry', twice([C(14, 3, 2030)]), ctx('1984-03-07', '2029-03-14'), { status: 'none', date: '' }],
  ['several qualifying', twice([C(14, 3, 2019), C(14, 3, 2014)]), ctx('1984-03-07', '2029-03-14'), { status: 'unverified' }],
  ['several qualifying, one read more often', [[C(14, 3, 2019), C(14, 3, 2014)], [C(14, 3, 2019)]], ctx('1984-03-07', '2029-03-14'), { status: 'unverified', date: '14.03.2019' }],
  ['one plausible not fitting', twice([C(19, 5, 2012)]), ctx('1984-03-07', '2029-03-14'), { status: 'none', date: '' }],
  ['two plausible not fitting', twice([C(19, 5, 2012), C(3, 9, 2016)]), ctx('1984-03-07', '2029-03-14'), { status: 'none', date: '' }],
  ['one fitting + one decoy', twice([C(19, 5, 2012), C(14, 3, 2019)]), ctx('1984-03-07', '2029-03-14'), { status: 'verified', date: '14.03.2019' }],
  ['16 years not fitting', twice([C(14, 3, 2013)]), ctx('1984-03-07', '2029-03-14'), { status: 'none', date: '' }],
  ['15 years fitting', twice([C(14, 3, 2014)]), ctx('1984-03-07', '2029-03-14'), { status: 'verified', date: '14.03.2014' }],
  ['no expiry', twice([C(14, 3, 2019)]), ctx('1984-03-07', ''), { status: 'none', date: '' }],
  ['no birth', twice([C(14, 3, 2019)]), ctx('', '2029-03-14'), { status: 'verified', date: '14.03.2019' }],
  ['2-digit, no birth, century by fit', twice([C(14, 3, 19, 2)]), ctx('', '2029-03-14'), { status: 'verified', date: '14.03.2019' }],
  ['same date twice', twice([C(14, 3, 2019), C(14, 3, 19, 2)]), ctx('1984-03-07', '2029-03-14'), { status: 'verified', date: '14.03.2019' }],
  ['today is ok', twice([C(22, 11, 2026)]), ctx('1984-03-07', '2036-11-22'), { status: 'verified', date: '22.11.2026' }],
  ['empty', [], ctx('1984-03-07', '2029-03-14'), { status: 'none', date: '' }],
  ['empty passes', [[], []], ctx('1984-03-07', '2029-03-14'), { status: 'none', date: '' }],
  // 2026-11-22 review, H1 reproductions: a single read of a misread year is never 'verified'
  ['misread expiry 2028 -> 2020 (named), one pass', once([C(10, 5, 2020)]), ctx('1985-03-15', '2028-05-10'), { status: 'unverified' }],
  ['misread expiry 2028 -> 2023, one pass', once([C(10, 5, 2023)]), ctx('1985-03-15', '2028-05-10'), { status: 'unverified' }],
  ['misread expiry 28 -> 20 (two digits), one pass', once([C(10, 5, 20, 2)]), ctx('1985-03-15', '2028-05-10'), { status: 'unverified' }],
  ['issue 2020 read as 2021, one pass', once([C(2, 1, 2021)]), ctx('1985-03-15', '2030-01-01'), { status: 'unverified' }],
  ['issue 2020 read as 2023, one pass', once([C(2, 1, 2023)]), ctx('1985-03-15', '2030-01-01'), { status: 'unverified' }],
  ['issue 2020 read as 2026, one pass', once([C(2, 1, 2026)]), ctx('1985-03-15', '2030-01-01'), { status: 'unverified' }],
  ['issue 2020 in one pass, 2021 in another', [[C(2, 1, 2020)], [C(2, 1, 2021)]], ctx('1985-03-15', '2030-01-01'), { status: 'unverified' }],
]

const key = (c) => `${c.day}.${c.month}.${c.year}/${c.yearDigits}`

async function check(dir) {
  const mod = await import(pathToFileURL(path.join(path.resolve(dir), 'src', 'issue-date.js')).href)
  const failures = []
  for (const [text, want] of FIND_CASES) {
    const got = mod.findDateCandidates(text)
    if (!Object.isFrozen(got)) failures.push(`find not frozen: ${text}`)
    const g = got.map(key).sort().join(' ')
    const w = want.map(key).sort().join(' ')
    if (g !== w) failures.push(`find "${text}": want [${w}] got [${g}]`)
  }
  for (const [label, cands, context, want] of PICK_CASES) {
    const got = mod.pickIssueDate(cands, context)
    if (!Object.isFrozen(got)) failures.push(`pick not frozen: ${label}`)
    if (got.status !== want.status || (want.date !== undefined && got.date !== want.date)) failures.push(`pick ${label}: want ${want.status} ${want.date ?? ''} got ${got.status} ${got.date}`)
    if (got.status !== 'verified' && got.warnings.length === 0) failures.push(`pick ${label}: no warning for ${got.status}`)
  }
  // fuzz against the reference: 1-4 passes over one document; each pass reads some of the printed dates, sometimes
  // with a misread year. `systematic` repeats the same misread in every pass that misreads (a blurred digit that
  // always reads the same wrong way); otherwise each misread is independent.
  let seed = 12345
  const rnd = () => {
    seed = (seed * 1103515245 + 12345) % 2147483648
    return seed / 2147483648
  }
  const pickInt = (lo, hi) => lo + Math.floor(rnd() * (hi - lo + 1))
  const stats = { disagreements: 0, wrongVerified: 0, truthWrongVerified: { independent: 0, systematic: 0 }, truthVerified: { independent: 0, systematic: 0 }, runs: { independent: 0, systematic: 0 } }
  const examples = []
  for (let i = 0; i < 30000; i += 1) {
    const systematic = rnd() < 0.5
    const mode = systematic ? 'systematic' : 'independent'
    const by = pickInt(1950, 2005)
    const birth = iso(by, pickInt(1, 12), pickInt(1, 28))
    const issueY = pickInt(2005, 2026)
    const im = pickInt(1, 12)
    const id = rnd() < 0.05 && im === 2 ? 29 : pickInt(1, 28)
    const issueValid = id <= dim(issueY, im)
    const n = [5, 10, 10, 10, 15, 7][pickInt(0, 5)]
    let expiry = issueValid ? iso(issueY + n, im, Math.min(id, dim(issueY + n, im))) : iso(2030, 1, 1)
    if (rnd() < 0.3) expiry = addDaysIso(expiry, -1)
    if (rnd() < 0.05) expiry = addDaysIso(expiry, pickInt(-3, 3))
    const issuePrinted = issueValid && rnd() < 0.9
    const expiryPrinted = rnd() < 0.5
    const [ey, em, ed] = expiry.split('-').map(Number)
    const fixedMisreadExpiry = C(ed, em, ey - pickInt(1, 16))
    const fixedMisreadIssue = C(id, im, issueY + [-3, -1, 1, 3, 6][pickInt(0, 4)])
    const passes = pickInt(1, 4)
    const reads = []
    for (let p = 0; p < passes; p += 1) {
      const cands = []
      if (rnd() < 0.4) {
        const [y, m, d] = birth.split('-').map(Number)
        cands.push(C(d, m, y))
      }
      if (issuePrinted) {
        const r = rnd()
        if (r < 0.55) cands.push(rnd() < 0.3 ? C(id, im, issueY % 100, 2) : C(id, im, issueY))
        else if (r < 0.7) cands.push(systematic ? fixedMisreadIssue : C(id, im, issueY + [-3, -1, 1, 3, 6][pickInt(0, 4)]))
      }
      if (expiryPrinted) {
        const r = rnd()
        if (r < 0.5) cands.push(C(ed, em, ey))
        else if (r < 0.65) cands.push(systematic ? fixedMisreadExpiry : C(ed, em, ey - pickInt(1, 16)))
      }
      if (rnd() < 0.15) cands.push(C(pickInt(1, 28), pickInt(1, 12), pickInt(1960, 2030)))
      reads.push(cands)
    }
    const context = { birthDate: rnd() < 0.1 ? '' : birth, expiryDate: rnd() < 0.05 ? '' : expiry, today: TODAY }
    const ref = refPick(reads, context)
    const got = mod.pickIssueDate(reads, context)
    const agree = got.status === ref.status && (ref.date === null ? ref.options.includes(got.date) : got.date === ref.date)
    if (!agree) {
      stats.disagreements += 1
      if (examples.length < 5) examples.push(`${JSON.stringify(reads)} ${JSON.stringify(context)} ref=${ref.status} ${ref.date ?? ref.options} got=${got.status} ${got.date}`)
    }
    if (got.status === 'verified' && !(ref.status === 'verified' && ref.date === got.date)) stats.wrongVerified += 1
    stats.runs[mode] += 1
    if (got.status === 'verified') {
      const truth = issuePrinted ? iso(issueY, im, id).split('-').reverse().join('.') : null
      if (got.date === truth) stats.truthVerified[mode] += 1
      else stats.truthWrongVerified[mode] += 1
    }
  }
  return { failures, ...stats, examples }
}

let failed = false
for (const dir of process.argv.slice(2)) {
  const { failures, disagreements, wrongVerified, truthWrongVerified, truthVerified, runs, examples } = await check(dir)
  process.stdout.write(`\n=== ${path.basename(dir)}: fixed-case failures ${failures.length}/${FIND_CASES.length + PICK_CASES.length}, fuzz disagreements ${disagreements}/30000, verified-but-reference-not ${wrongVerified}\n`)
  for (const mode of ['independent', 'systematic']) {
    process.stdout.write(`  ground truth, ${mode} misreads (${runs[mode]} documents): verified correct ${truthVerified[mode]}, verified WRONG ${truthWrongVerified[mode]}\n`)
  }
  failures.forEach((f) => process.stdout.write(`  - ${f}\n`))
  examples.forEach((e) => process.stdout.write(`  fuzz: ${e}\n`))
  if (failures.length > 0 || disagreements > 0 || wrongVerified > 0) failed = true
}
if (failed) process.exitCode = 1
