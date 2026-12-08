// The server function of "Send a test alert" (see test-alert-work.ts). It sends messages, so it is a POST.
import { createServerFn } from '@tanstack/react-start'
import { getServices } from '#/container'
import { adminAuth } from '#/platform/auth/admin-auth'
import { sendTestAlertFromAdmin } from './test-alert-work'

export const sendTestAlertFn = createServerFn({ method: 'POST' })
  .middleware([adminAuth])
  .handler(() => sendTestAlertFromAdmin(getServices()))
