// The server function behind the admin header (see layout-work.ts).
import { createServerFn } from '@tanstack/react-start'
import { getServices } from '#/container'
import { adminAuth } from '#/platform/auth/admin-auth'
import { loadAdminLayout } from './layout-work'

export const getAdminLayout = createServerFn({ method: 'GET' })
  .middleware([adminAuth])
  .handler(() => {
    const services = getServices()
    return loadAdminLayout(services, services.now())
  })
