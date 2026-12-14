// What a new access point is pre-set to. Plain instructions (directions, how to find the building) have nothing to
// protect, and decision 97 promises directions from the first visit; a code stays behind check-in. The owner can
// still change the choice: this only decides what the form starts with.
import type { AccessPointsView } from '#/server/admin/access-points-work'

type Point = AccessPointsView['points'][number]
type Method = Point['method']
type ShowFrom = Point['showFrom']

export function defaultShowFrom(method: Method): ShowFrom {
  return method === 'instructions' ? 'always' : 'after_check_in'
}
