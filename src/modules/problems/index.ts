// The pure door of the problems module: the categories a guest can pick and the report rules (what a report may hold,
// when a stay may report, the daily cap). Safe in the browser: no Drizzle, no repo. The queries on `problem_report`
// are behind index.server.ts.
export { PROBLEM_CATEGORIES } from './model/code-lists'
export type { ProblemCategory } from './model/code-lists'
export {
  MAX_REPORTS_PER_STAY_PER_DAY,
  PROBLEM_MESSAGE_MAX,
  isReportingOpen,
  parseOwnerNote,
  parseProblemReport,
  reportDayStart,
} from './model/report'
export type { ProblemReportInput } from './model/report'
