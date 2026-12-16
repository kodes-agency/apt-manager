// "Late check-out? Ask in the booking chat." (decision 167): one question and where to ask it. A booking
// from a platform with a chat the host answers in (the door-code chat's rule, decision 94) is told the chat; any other
// booking is told to write to us, through the report page this page already links from the arrival day.
import { Text, useT } from '#/ui'
import type { Locale, TextSize, TextTone } from '#/ui'
import type { AskQuestion } from './ask-question'
import { GuestLink } from './guest-link'
import { homeMessages } from './home-messages'

interface AskTheHostProps {
  readonly question: AskQuestion
  readonly hasBookingChat: boolean
  /** The report page takes messages now (the "Report a problem" gate). */
  readonly canWrite: boolean
  readonly token: string
  readonly lang: Locale | undefined
  readonly size?: TextSize
  readonly tone?: TextTone
}

export function AskTheHost({
  question,
  hasBookingChat,
  canWrite,
  token,
  lang,
  size,
  tone,
}: AskTheHostProps) {
  const t = useT(homeMessages)
  return (
    <Text size={size} tone={tone}>
      {t(question)} <AskWhere {...{ hasBookingChat, canWrite, token, lang }} />
    </Text>
  )
}

export function AskWhere({
  hasBookingChat,
  canWrite,
  token,
  lang,
}: Pick<AskTheHostProps, 'hasBookingChat' | 'canWrite' | 'token' | 'lang'>) {
  const t = useT(homeMessages)
  if (hasBookingChat) return <>{t('askInChat')}</>
  if (!canWrite) return <>{t('askWriteToHost')}</>
  return (
    <>
      <GuestLink to="/s/$token/report" token={token} lang={lang}>
        {t('askWriteToUs')}
      </GuestLink>
      .
    </>
  )
}
