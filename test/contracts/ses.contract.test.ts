// Synthetic replies only. A timeout after SES accepts an email is ambiguous, so one call gets one attempt.
import { createSesNotifier } from '#/integrations/aws'
import { notifierContract } from './notifier.contract'
import type { NotifierHarness, NotifierSetup } from './notifier.contract'

const mail = {
  accessKeyId: 'fixture-key-id',
  secretAccessKey: 'fixture-secret',
  region: 'eu-west-3',
  from: 'alerts@example.test',
  to: 'owner@example.test',
}

const failures = {
  network: 0,
  rate_limited: 429,
  unauthorized: 403,
  rejected: 400,
  unknown: 500,
}

function setup(status: number): NotifierSetup {
  const subjects: string[] = []
  const problems: string[] = []
  const fetchImpl: typeof fetch = (url, init) => {
    if (
      String(url) !==
        'https://email.eu-west-3.amazonaws.com/v2/email/outbound-emails' ||
      init?.method !== 'POST'
    ) {
      problems.push('unexpected endpoint')
    }
    const body = JSON.parse(String(init?.body)) as {
      Content: { Simple: { Subject: { Data: string } } }
    }
    subjects.push(body.Content.Simple.Subject.Data)
    if (status === 0) return Promise.reject(new Error(mail.secretAccessKey))
    return Promise.resolve(
      Response.json(
        status === 200
          ? { MessageId: 'ses-fixture' }
          : { message: mail.secretAccessKey },
        { status },
      ),
    )
  }
  return {
    notifier: createSesNotifier({ ...mail, fetchImpl }),
    delivered: () => subjects,
    attempts: () => subjects.length,
    problems: () => problems,
  }
}

const harness: NotifierHarness = {
  channel: 'email',
  secrets: [mail.to, mail.from, mail.secretAccessKey, mail.accessKeyId],
  healthy: () => setup(200),
  failing: (kind) => setup(failures[kind]),
}

notifierContract('Amazon SES v2', harness)
