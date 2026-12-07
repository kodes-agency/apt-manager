// Keeps the cookies a server sets, like a browser would, for requests made in tests.

export interface CookieJar {
  header: () => string
  store: (response: Response) => void
  has: (namePart: string) => boolean
}

export function createCookieJar(): CookieJar {
  let cookies = new Map<string, string>()
  return {
    header: () =>
      [...cookies].map(([name, value]) => `${name}=${value}`).join('; '),
    store(response) {
      const next = new Map(cookies)
      for (const line of response.headers.getSetCookie()) {
        const [pair = '', ...attributes] = line.split(';')
        const separator = pair.indexOf('=')
        const name = pair.slice(0, separator).trim()
        const value = pair.slice(separator + 1).trim()
        const expired = attributes.some((attribute) =>
          /^\s*max-age=0\s*$/i.test(attribute),
        )
        if (expired || value === '') next.delete(name)
        else next.set(name, value)
      }
      cookies = next
    },
    has: (namePart) =>
      [...cookies.keys()].some((name) => name.includes(namePart)),
  }
}
