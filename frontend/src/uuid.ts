/**
 * The version 5 UUID of a name inside a namespace, which is another UUID: the same on every device and on the server.
 * Not with `crypto.subtle`: it is asynchronous, and waiting for it would end the transaction of the local database.
 */
export function nameUuid(namespace: string, name: string): string {
  const id = namespace.replaceAll('-', '').match(/../g)!.map((byte) => parseInt(byte, 16))
  const hash = sha1([...id, ...new TextEncoder().encode(name)]).slice(0, 16)
  hash[6] = (hash[6]! & 0x0f) | 0x50
  hash[8] = (hash[8]! & 0x3f) | 0x80
  const hex = hash.map((byte) => byte.toString(16).padStart(2, '0')).join('')
  return hex.replace(/^(.{8})(.{4})(.{4})(.{4})/, '$1-$2-$3-$4-')
}

function sha1(message: number[]): number[] {
  const padding = (119 - (message.length % 64)) % 64
  const bytes = Uint8Array.from([...message, 0x80, ...Array<number>(padding).fill(0), 0, 0, 0, 0, 0, 0, 0, 0])
  const view = new DataView(bytes.buffer)
  view.setUint32(bytes.length - 4, message.length * 8)
  const rotate = (word: number, bits: number) => (word << bits) | (word >>> (32 - bits))

  let state = [0x67452301, 0xefcdab89, 0x98badcfe, 0x10325476, 0xc3d2e1f0]
  for (let block = 0; block < bytes.length; block += 64) {
    const words = Array.from({ length: 16 }, (_, index) => view.getInt32(block + index * 4))
    for (let i = 16; i < 80; i++) words.push(rotate(words[i - 3]! ^ words[i - 8]! ^ words[i - 14]! ^ words[i - 16]!, 1))
    let [a, b, c, d, e] = state as [number, number, number, number, number]
    for (let i = 0; i < 80; i++) {
      const [mix, constant] =
        i < 20 ? [(b & c) | (~b & d), 0x5a827999]
        : i < 40 ? [b ^ c ^ d, 0x6ed9eba1]
        : i < 60 ? [(b & c) | (b & d) | (c & d), 0x8f1bbcdc]
        : [b ^ c ^ d, 0xca62c1d6]
      const next = (rotate(a, 5) + mix + e + constant + words[i]!) | 0
      ;[a, b, c, d, e] = [next, a, rotate(b, 30), c, d]
    }
    state = [a, b, c, d, e].map((word, index) => (word + state[index]!) | 0)
  }
  return state.flatMap((word) => [word >>> 24, (word >>> 16) & 0xff, (word >>> 8) & 0xff, word & 0xff])
}
