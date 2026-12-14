// Whether door codes are paused on purpose, from the layout the admin shell already loaded on this navigation.
import { useMatch } from '@tanstack/react-router'
import { isDoorCodesPaused } from './door-code-words'

export function useDoorCodesPaused(): boolean {
  const layout = useMatch({
    from: '/admin',
    select: (match) => match.loaderData,
  })
  return isDoorCodesPaused(layout)
}
