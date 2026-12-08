// The server functions of the problems page (see problems-work.ts). Reading a report's text is audited, so it is a
// POST like resolving; the list is a GET and never carries the text.
import { createServerFn } from '@tanstack/react-start'
import { z } from 'zod'
import { getServices } from '#/container'
import { adminAuth } from '#/platform/auth/admin-auth'
import {
  loadProblemsView,
  openProblemText,
  resolveProblemFromAdmin,
} from './problems-work'

const MAX_ID_LENGTH = 64
// The flow trims and checks the note (1000 characters); this only stops an oversized body early.
const MAX_NOTE_INPUT = 2000

const reportInput = z.object({ reportId: z.string().max(MAX_ID_LENGTH) })

export const getProblemsView = createServerFn({ method: 'GET' })
  .middleware([adminAuth])
  .handler(() => loadProblemsView(getServices()))

export const readProblemTextFn = createServerFn({ method: 'POST' })
  .middleware([adminAuth])
  .validator(reportInput)
  .handler(({ data }) => openProblemText(getServices(), data.reportId))

export const resolveProblemFn = createServerFn({ method: 'POST' })
  .middleware([adminAuth])
  .validator(
    reportInput.extend({
      ownerNote: z.string().max(MAX_NOTE_INPUT).optional(),
    }),
  )
  .handler(({ data }) => resolveProblemFromAdmin(getServices(), data))
