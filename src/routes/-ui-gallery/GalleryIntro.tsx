import { Cluster, Heading, Lede, LinkButton, Stack } from '#/ui'
import type { ShellVariant } from '#/ui'

const SWATCHES = [
  ['paper', 'Paper'],
  ['paper-raised', 'Raised'],
  ['paper-sunk', 'Desk'],
  ['ink', 'Ink'],
  ['ink-soft', 'Soft ink'],
  ['accent', 'Bookcloth'],
  ['ribbon', 'Gilt ribbon'],
  ['success', 'Success'],
  ['warning', 'Warning'],
  ['danger', 'Danger'],
  ['info', 'Info'],
] as const

interface GalleryIntroProps {
  readonly shell: ShellVariant
  readonly guestHref: string
  readonly adminHref: string
}

export function GalleryIntro({
  shell,
  guestHref,
  adminHref,
}: GalleryIntroProps) {
  return (
    <Stack gap="lg">
      <Heading level={1} size="display" kicker="Design system">
        The welcome book and the ledger
      </Heading>
      <Lede>
        Guests read a printed welcome book: warm paper, ink, Alegreya, calm
        spacing. The owner works in a ledger from the same bindery: Alegreya
        Sans, ruled tables, more on each page.
      </Lede>
      <Cluster gap="sm">
        <LinkButton
          href={guestHref}
          variant={shell === 'guest' ? 'primary' : 'secondary'}
          aria-current={shell === 'guest' ? 'page' : undefined}
        >
          Guest shell
        </LinkButton>
        <LinkButton
          href={adminHref}
          variant={shell === 'admin' ? 'primary' : 'secondary'}
          aria-current={shell === 'admin' ? 'page' : undefined}
        >
          Admin shell
        </LinkButton>
      </Cluster>
      <ul className="gallery-swatches" aria-label="Palette">
        {SWATCHES.map(([token, name]) => (
          <li key={token} className={`gallery-swatch gallery-swatch--${token}`}>
            <span>{name}</span>
            <code>--{token}</code>
          </li>
        ))}
      </ul>
    </Stack>
  )
}
