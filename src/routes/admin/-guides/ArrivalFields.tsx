import {
  MAX_LABEL_LENGTH,
  MAX_ROUTE_LENGTH,
  MAX_STEP_LENGTH,
  MAX_VALUE_LENGTH,
} from '#/modules/guides'
import { Stack, TextAreaField, TextField } from '#/ui'

interface Props {
  readonly type: 'arrival' | 'door'
  readonly values: Readonly<Partial<Record<string, string>>>
  readonly issues: Readonly<Partial<Record<string, string>>>
}

const notes = [
  [
    'car',
    'Driving and parking',
    'Where to unload, where to park, prices, hours, payment and how to walk back.',
  ],
  ['taxi', 'Taxi drop-off', 'Where to stop and what to tell the driver.'],
  [
    'transit',
    'Public transport',
    'Lines, stops, exits and the walk from the nearest stop.',
  ],
  [
    'airport',
    'From the airport',
    'Terminal, transfer and which way to walk on arrival.',
  ],
] as const

export function ArrivalFields({ type, values, issues }: Props) {
  function pair(
    name: string,
    label: string,
    maxLength: number,
    multiline = false,
  ) {
    return (
      <div className="guides-pair">
        {(['en', 'bg'] as const).map((lang) => {
          const field = name + (lang === 'en' ? 'En' : 'Bg')
          const input = {
            label: label + (lang === 'en' ? ' (English)' : ' (Bulgarian)'),
            name: field,
            lang,
            maxLength,
            defaultValue: values[field] ?? '',
            error: issues[field],
          }
          return multiline ? (
            <TextAreaField key={field} {...input} rows={3} />
          ) : (
            <TextField key={field} {...input} />
          )
        })}
      </div>
    )
  }
  function pin(name: string, label: string) {
    return (
      <TextField
        name={name}
        label={label}
        maxLength={80}
        hint="Paste latitude, longitude in decimal degrees. Check the pin in Preview."
        autoComplete="off"
        spellCheck={false}
        defaultValue={values[name] ?? ''}
        error={issues[name]}
      />
    )
  }
  if (type === 'door')
    return (
      <>
        <p className="guides-hint">
          Only guests assigned to this apartment see these instructions, from
          the stage in Details. The floor comes from apartment settings. Keep
          all codes in Access points.
        </p>
        {pair(
          'body',
          'From the lift or stairs to the door',
          MAX_STEP_LENGTH,
          true,
        )}
        <p className="guides-hint">
          Add a door photo or numbered steps as separate blocks below.
        </p>
      </>
    )
  return (
    <>
      <p className="guides-hint">
        Guests see this from their first visit. Add an address and entrance
        landmark in at least one language and a pin for the entrance. Keep codes
        and apartment details out of shared directions.
      </p>
      {pair('address', 'Street address', MAX_VALUE_LENGTH)}
      {pair('entrance', 'Entrance landmark', MAX_LABEL_LENGTH)}
      {pin('pin', 'Building entrance pin')}
      <p className="guides-hint">
        Add the routes guests can use. Empty routes stay hidden. Add photos and
        numbered steps as separate blocks in walking order. Your first photo
        appears on Home.
      </p>
      {notes.map(([name, label, hint]) => (
        <Stack gap="xs" key={name}>
          <p className="guides-hint">{hint}</p>
          {pair(name, label, MAX_ROUTE_LENGTH, true)}
          {name === 'car' ? pin('parkingPin', 'Parking pin (optional)') : null}
        </Stack>
      ))}
    </>
  )
}
