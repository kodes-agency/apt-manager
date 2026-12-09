// The names the app shows, in one place. The property brand is what guests see (the apartments' name and city); the
// admin brand is the owner's side (the admin header, the sign-in, the authenticator entry). Today both are the
// property's name; a hosted product would give the admin side its own name here and leave the guests' alone.
// In shared/ rather than ui/ because the owner login in platform/ names the authenticator entry too.

/** The property's name on every guest page. */
export const PROPERTY_BRAND = 'Elegance Expo'

/** The city under the property's name, in each guest language. */
export const PROPERTY_CITY = { en: 'Sofia', bg: 'София' } as const

/** The name on the owner's pages. */
export const ADMIN_BRAND = PROPERTY_BRAND

/**
 * How the owner's authenticator app and passkeys name the account (TOTP issuer, passkey relying party name). A new
 * value shows only on entries added after it; the ones already on the owner's phone keep the old name.
 */
export const AUTH_APP_NAME = `${ADMIN_BRAND} admin`
