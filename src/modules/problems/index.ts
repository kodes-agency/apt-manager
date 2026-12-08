// The public face of the problems module: the fixed list of categories a guest can pick.
import type { PROBLEM_CATEGORIES } from './schema'

export { PROBLEM_CATEGORIES } from './schema'
export type ProblemCategory = (typeof PROBLEM_CATEGORIES)[number]
