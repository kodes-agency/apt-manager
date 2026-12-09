import { createFileRoute } from '@tanstack/react-router'
import { PROPERTY_BRAND, PROPERTY_CITY } from '#/shared/brand'
import { Card, Heading, PageShell, Stack, Text } from '#/ui'

export const Route = createFileRoute('/')({ component: Landing })

function Landing() {
  return (
    <PageShell
      variant="guest"
      brand={PROPERTY_BRAND}
      brandNote={`${PROPERTY_CITY.en} · ${PROPERTY_CITY.bg}`}
      footer={`${PROPERTY_BRAND} · ${PROPERTY_CITY.en}`}
    >
      <Stack gap="xl">
        <Heading level={1} size="display" kicker="Guest book · Книга за гости">
          Welcome. <span lang="bg">Добре дошли.</span>
        </Heading>
        <Card padding="lg">
          <Text size="lg">
            Please open the personal link from your booking chat.
          </Text>
          <Text size="lg" tone="soft">
            <span lang="bg">
              Моля, отворете личния линк от чата на резервацията си.
            </span>
          </Text>
        </Card>
      </Stack>
    </PageShell>
  )
}
