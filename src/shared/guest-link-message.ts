import { PROPERTY_BRAND } from './brand'

/** One private URL in the booking chat. Never include a PIN or ask for document details in the thread. */
export function guestLinkMessage(url: string): string {
  return `Добре дошли в ${PROPERTY_BRAND}! Моля, използвайте личния линк по-долу, за да регистрирате всички гости преди пристигането си. Българското законодателство изисква да регистрираме всеки гост. Ако предпочитате друг начин за регистрация, пишете ни тук.

Welcome to ${PROPERTY_BRAND}! Please use the private link below to register everyone in your group before arrival. Bulgarian law requires us to register each guest. If you prefer to check in another way, please message us here.

${url}`
}
