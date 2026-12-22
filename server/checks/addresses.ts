/**
 * Whether text is a secure web address: https, with a site, and nothing that is not part of an address, such as a
 * space. Used before an address is sent to the funding validator, and before an address from it is made a link
 */
export default function isSecureAddress(text: string): boolean {
  if (/\s/.test(text)) return false
  const address = URL.parse(text)
  return address?.protocol === 'https:' && address.hostname !== ''
}
