// Overview. Its data comes from an admin server function guarded by adminAuth (P0.4 check 6).
import { createFileRoute } from '@tanstack/react-router'
import { createServerFn } from '@tanstack/react-start'
import { count, max } from 'drizzle-orm'
import { adminAuth } from '#/platform/auth/admin-auth'
import { getDb } from '#/platform/db/client'
import { beds24WebhookEvents } from '#/platform/db/schema'

export const getAdminOverview = createServerFn({ method: 'GET' })
  .middleware([adminAuth])
  .handler(async ({ context }) => {
    const [row] = await getDb()
      .select({
        events: count(),
        lastAt: max(beds24WebhookEvents.receivedAt),
      })
      .from(beds24WebhookEvents)
    return {
      ownerEmail: context.owner.email,
      webhookEvents: row.events,
      lastWebhookAt: row.lastAt ? row.lastAt.toISOString() : null,
    }
  })

export const Route = createFileRoute('/admin/')({
  loader: () => getAdminOverview(),
  component: Overview,
})

const SOFIA_TIME = new Intl.DateTimeFormat('en-GB', {
  dateStyle: 'medium',
  timeStyle: 'short',
  timeZone: 'Europe/Sofia',
})

function Overview() {
  const overview = Route.useLoaderData()
  return (
    <section aria-labelledby="overview-heading">
      <h1 id="overview-heading">Overview</h1>
      <p className="lede">Signed in as {overview.ownerEmail}.</p>
      <dl className="facts">
        <div>
          <dt>Beds24 webhooks received</dt>
          <dd>{overview.webhookEvents}</dd>
        </div>
        <div>
          <dt>Last one</dt>
          <dd>
            {overview.lastWebhookAt
              ? SOFIA_TIME.format(new Date(overview.lastWebhookAt))
              : 'None yet'}
          </dd>
        </div>
      </dl>
    </section>
  )
}
