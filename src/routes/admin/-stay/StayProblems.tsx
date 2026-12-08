// The stay's problem reports on its stay page (product spec 3.7), open first, with the same "Read the message" and
// "Resolve" as the problems page. Nothing shows when the stay has none.
import type { AdminProblemItem } from '#/server/admin/problems-work'
import { Card } from '#/ui'
import { ProblemCard } from '../-ops/ProblemCard'

export function StayProblems({
  problems,
  today,
}: {
  readonly problems: readonly AdminProblemItem[]
  readonly today: string
}) {
  if (problems.length === 0) return null
  return (
    <Card as="section" tone="sheet" title="Problem reports" titleLevel={2}>
      <ul className="ops-list" aria-label="Problem reports of this stay">
        {problems.map((problem) => (
          <ProblemCard
            key={problem.id}
            problem={problem}
            titleLevel={3}
            today={today}
            showStay={false}
          />
        ))}
      </ul>
    </Card>
  )
}
