// The server door of the problems module: the queries on `problem_report`. Server code only; Start refuses a
// `*.server.*` file in the browser build.
export {
  countOpenReports,
  countOpenStayReports,
  countStayReportsSince,
  createProblemReport,
  eraseStayReportTexts,
  findReportByClientId,
  getProblemReport,
  listGuestReportHistory,
  listStayReports,
  purgeReportTextsDepartedBy,
  resolveProblemReport,
} from './repo'
export type { ProblemReport } from './repo'
