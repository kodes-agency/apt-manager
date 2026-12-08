// Problem reports (product spec 3.7): open ones first, then the latest resolved ones. The guest's text stays behind
// "Read the message" (audited); "Resolve" closes the report and its alert. No photos yet.
import { createFileRoute } from '@tanstack/react-router'
import { getProblemsView } from '#/server/admin/problems'
import { EmptyState, Heading, Lede, Stack } from '#/ui'
import { ProblemCard } from './-ops/ProblemCard'
import { AdminRouteError, AdminRoutePending } from './-shared/AdminFailure'

export const Route = createFileRoute('/admin/problems')({
  loader: () => getProblemsView(),
  head: () => ({ meta: [{ title: 'Problems · admin' }] }),
  component: Problems,
  errorComponent: AdminRouteError,
  pendingComponent: AdminRoutePending,
})

function Problems() {
  const { open, resolved, today } = Route.useLoaderData()
  return (
    <Stack gap="xl">
      <Stack as="section" gap="md" labelledBy="open-problems-heading">
        <Heading level={1} id="open-problems-heading" kicker="From guests">
          Problems
        </Heading>
        <Lede>
          What guests reported during their stay, newest first. Reading a
          message is logged. Resolve a report once it is dealt with; its alert
          closes with it.
        </Lede>
        {open.length === 0 ? (
          <EmptyState title="Nothing open" titleLevel={2}>
            No guest is waiting on a problem.
          </EmptyState>
        ) : (
          <ul className="ops-list" aria-label="Open problem reports">
            {open.map((problem) => (
              <ProblemCard
                key={problem.id}
                problem={problem}
                titleLevel={2}
                today={today}
              />
            ))}
          </ul>
        )}
      </Stack>
      <Stack as="section" gap="md" labelledBy="resolved-problems-heading">
        <Heading level={2} id="resolved-problems-heading">
          Resolved
        </Heading>
        {resolved.length === 0 ? (
          <EmptyState title="None resolved yet" titleLevel={3}>
            Resolved reports stay listed here.
          </EmptyState>
        ) : (
          <ul className="ops-list" aria-label="Resolved problem reports">
            {resolved.map((problem) => (
              <ProblemCard
                key={problem.id}
                problem={problem}
                titleLevel={3}
                today={today}
              />
            ))}
          </ul>
        )}
      </Stack>
    </Stack>
  )
}
