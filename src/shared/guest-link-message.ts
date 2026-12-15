import { PROPERTY_BRAND } from './brand'

/** One private URL in the booking chat. Never include a PIN or ask for document details in the thread. */
export function guestLinkMessage(url: string): string {
  return `Здравейте! 😊 Благодаря ви, че избрахте ${PROPERTY_BRAND}. Очаквам ви с радост в София!

За да спестите време при пристигането си, можете да регистрирате всички гости предварително чрез личния линк по-долу. По закон в България трябва да регистрираме всеки гост. Ако предпочитате друг начин, просто ми пишете тук.

Насреща съм за всякакви въпроси! С радост ще ви упътя или ще ви препоръчам къде да хапнете наблизо.

Hi there! 😊 Thanks for choosing ${PROPERTY_BRAND}. I’m looking forward to hosting you in Sofia!

To save time when you arrive, you can register everyone in advance using the private link below. Bulgarian law requires us to register each guest. If you’d prefer to register another way, just message me here.

I’m happy to help with any questions, whether you need directions or a recommendation for dinner nearby!

${url}`
}
