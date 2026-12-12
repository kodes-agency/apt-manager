// The words of the emergency line (112) on the access and report pages, in English and Bulgarian.
import { defineCatalogue } from '#/ui'

/** The European emergency number: it works from any phone in Bulgaria, with or without a SIM card. */
export const EMERGENCY_NUMBER = '112'

export const emergencyMessages = defineCatalogue({
  en: {
    emergencyText: 'Emergency (police, fire, ambulance):',
    emergencyCall: 'Call 112',
  },
  bg: {
    emergencyText: 'Спешен случай (полиция, пожарна, линейка):',
    emergencyCall: 'Обадете се на 112',
  },
})
