// The public face of the problems module: the fixed list of categories a guest can pick, the report rules (what a
// report may hold, when a stay may report, the daily cap) and the queries on `problem_report`.
export { PROBLEM_CATEGORIES, PROBLEM_REPORT_STATUSES } from './model/code-lists'
export {
  MAX_REPORTS_PER_STAY_PER_DAY,
  OWNER_NOTE_MAX,
  PROBLEM_MESSAGE_MAX,
  isReportingOpen,
  parseOwnerNote,
  parseProblemReport,
  reportDayStart,
} from './model/report'
export type { ProblemReportInput, ReportingStay } from './model/report'
export {
  countOpenReports,
  countOpenStayReports,
  countStayReportsSince,
  createProblemReport,
  eraseStayReportTexts,
  findReportByClientId,
  getProblemReport,
  listStayReports,
  purgeReportTextsDepartedBy,
  resolveProblemReport,
} from './repo'
export type {
  CreateOutcome,
  NewProblemReport,
  ProblemCategory,
  ProblemReport,
  ProblemStatus,
  ProblemsDb,
} from './repo'
