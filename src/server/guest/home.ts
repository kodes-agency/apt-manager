// The guest home page's server function: opens the link, then loads the stay's home (src/flows/load-guest-home.ts).
import { createServerFn } from '@tanstack/react-start'
import { setResponseStatus } from '@tanstack/react-start/server'
import { getServices } from '#/container'
import { loadGuestHome } from '#/flows/load-guest-home'
import type { GuestHomeResult } from '#/flows/load-guest-home'
import { readGuestPageSettings } from '#/flows/guest-settings'
import { guestTokenInput, openLinkForRequest } from './open-link'

const NOT_FOUND = 404

export type GuestHomeAnswer =
  | { readonly kind: 'unavailable' }
  | { readonly kind: 'ok'; readonly result: GuestHomeResult }

export const getGuestHome = createServerFn({ method: 'GET' })
  .validator(guestTokenInput)
  .handler(async ({ data }): Promise<GuestHomeAnswer> => {
    const services = getServices()
    const opened = await openLinkForRequest(services, data.token)
    if (opened.kind !== 'ok') {
      setResponseStatus(NOT_FOUND)
      return { kind: 'unavailable' }
    }
    const settings = await readGuestPageSettings(services.db)
    const result = await loadGuestHome(
      { stayId: opened.stayId, held: opened.held },
      {
        db: services.db,
        cipher: services.cipher,
        now: services.now,
        stayTimes: settings.stayTimes,
      },
    )
    if (result === null) {
      setResponseStatus(NOT_FOUND)
      return { kind: 'unavailable' }
    }
    return { kind: 'ok', result }
  })
