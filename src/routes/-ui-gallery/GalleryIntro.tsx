import { Cluster, Heading, Lede, LinkButton, Stack } from '#/ui'
import type { ShellVariant } from '#/ui'

const SWATCHES = [
  ['paper', 'Limestone'],
  ['paper-raised', 'Plaster'],
  ['paper-sunk', 'Well'],
  ['ink', 'Ink'],
  ['ink-soft', 'Soft ink'],
  ['accent', 'Pine'],
  ['ribbon', 'Brass'],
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
        Keycard
      </Heading>
      <Lede>
        A quiet boutique hotel: limestone and plaster, pine for actions, a
        little brass. Titles in Cormorant Garamond, everything else in Manrope.
        The owner's pages use the same parts, set denser.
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
