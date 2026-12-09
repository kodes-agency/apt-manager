// How often the frequent job runs. Its cron, the job watch's expected interval and every owner message that names
// the run are built from this, so a new cadence changes them together. The job keeps its stored name
// (`every-5-minutes`): the lease and the job records are keyed by it.

/** Minutes between two runs of the frequent job. */
export const FREQUENT_JOB_MINUTES = 5

/** The frequent run as owner messages name it: "the next 5-minute run". */
export const FREQUENT_RUN = `${FREQUENT_JOB_MINUTES}-minute run`
