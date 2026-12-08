// Hands text to the browser as a file download, byte for byte: a Blob of the string is UTF-8 and keeps a leading
// byte order mark and every CRLF. An anchor with `download` is not a request or a navigation the Content-Security-
// Policy governs, so no policy source is needed for it.
export function saveTextFile(
  filename: string,
  text: string,
  type = 'text/csv;charset=utf-8',
): void {
  const url = URL.createObjectURL(new Blob([text], { type }))
  const link = document.createElement('a')
  link.href = url
  link.download = filename
  document.body.append(link)
  link.click()
  link.remove()
  setTimeout(() => URL.revokeObjectURL(url), 0)
}
