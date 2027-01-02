// Tidehall's fallback for networks where WebRTC can't find a route. Public
// keys travel via the same authenticated PeerJS socket as a WebRTC offer.
// Each attempt gets its own non-exportable private key. The HTTPS service
// sees a random queue identifier, direction, sequence numbers and ciphertext.
const endpoint = 'https://tidehall-relay.bfarmtruck.chatgpt.site/v1'
const curve = { name: 'ECDH', namedCurve: 'P-256' }
const context = new TextEncoder().encode('Tidehall relay v1')
const packetSize = 48 * 1024
const maxMessage = 3000000

function encode(bytes) {
  let text = ''
  for (let i = 0; i < bytes.length; i += 8192) text += String.fromCharCode(...bytes.subarray(i, i + 8192))
  return btoa(text).replaceAll('+', '-').replaceAll('/', '_').replace(/=+$/, '')
}
const decode = (value) => Uint8Array.from(atob(value.replaceAll('-', '+').replaceAll('_', '/')), (c) => c.charCodeAt(0))

export async function offerKey() {
  const pair = await crypto.subtle.generateKey(curve, false, ['deriveBits'])
  const publicKey = encode(new Uint8Array(await crypto.subtle.exportKey('raw', pair.publicKey)))
  return { publicKey, privateKey: pair.privateKey }
}

export async function relayKeys(ours, theirs) {
  if (typeof theirs !== 'string' || !/^[\w-]{87}$/.test(theirs) || theirs === ours.publicKey) throw Error('Invalid player key')
  const other = await crypto.subtle.importKey('raw', decode(theirs), curve, false, [])
  const shared = await crypto.subtle.deriveBits({ name: 'ECDH', public: other }, ours.privateKey, 256)
  const base = await crypto.subtle.importKey('raw', shared, 'HKDF', false, ['deriveBits'])
  const material = await crypto.subtle.deriveBits({ name: 'HKDF', hash: 'SHA-256', salt: new Uint8Array(32), info: context }, base, 512)
  const key = await crypto.subtle.importKey('raw', material.slice(32), 'AES-GCM', false, ['encrypt', 'decrypt'])
  return { id: encode(new Uint8Array(material, 0, 32)), key }
}

// A fresh key per connection and disjoint counters for the two directions.
// On retry, resend the original ciphertext. Never encrypt twice with one IV.
function params(side, seq) {
  const iv = new Uint8Array(12)
  iv[0] = side
  new DataView(iv.buffer).setUint32(8, seq)
  return { name: 'AES-GCM', iv, additionalData: context }
}

export class RelayChannel {
  constructor(keys, side) {
    this.keys = keys
    this.side = side
    this.relay = true
    this.open = false
    this.events = new Map()
    this.out = []
    this.queued = 0
    this.input = new Uint8Array()
    this.sent = this.received = this.ack = this.failures = 0
  }
  on(name, fn) {
    this.events.set(name, fn)
  }
  start() {
    if (this.closed || this.open) return
    this.open = true
    this.heard = this.wrote = this.active = Date.now()
    this.events.get('open')?.()
    this.#schedule(20)
  }
  send(bytes) {
    if (!this.open || this.closing) return
    if (bytes.length > maxMessage || this.queued + bytes.length > 2 * maxMessage) return this.#finish()
    const size = new Uint8Array(4)
    new DataView(size.buffer).setUint32(0, bytes.length)
    this.out.push(size, bytes)
    this.queued += 4 + bytes.length
    this.#schedule(12)
  }
  close() {
    if (this.closed || this.closing) return
    if (!this.open) return this.#finish()
    // A length of zero is an authenticated goodbye. Drain a final leave/bye
    // message first, even if the regular poll is already in flight.
    this.out.push(new Uint8Array(4))
    this.queued += 4
    this.closing = true
    this.grace = setTimeout(() => this.#finish(), 4500)
    this.#schedule(0)
  }
  #finish() {
    if (this.closed) return
    this.open = false
    this.closed = true
    clearTimeout(this.timer)
    clearTimeout(this.grace)
    this.abort?.abort()
    this.onFinish?.()
    this.events.get('close')?.()
    this.events.clear()
  }
  #schedule(delay) {
    if (!this.open || this.busy) return
    clearTimeout(this.timer)
    this.timer = setTimeout(() => this.#poll(), delay)
  }
  #packet() {
    const bytes = new Uint8Array(Math.min(this.queued, packetSize))
    let at = 0
    while (at < bytes.length) {
      const first = this.out[0]
      const slice = first.subarray(0, bytes.length - at)
      bytes.set(slice, at)
      at += slice.length
      if (first.length === slice.length) this.out.shift()
      else this.out[0] = first.subarray(slice.length)
    }
    this.queued -= at
    return bytes
  }
  #consume(bytes) {
    if (!bytes.length) return // encrypted heartbeat
    this.active = Date.now()
    const data = new Uint8Array(this.input.length + bytes.length)
    data.set(this.input)
    data.set(bytes, this.input.length)
    const view = new DataView(data.buffer)
    let at = 0
    while (data.length - at >= 4) {
      const length = view.getUint32(at)
      if (!length || length > maxMessage) return this.#finish()
      if (data.length - at - 4 < length) break
      at += 4
      this.events.get('data')?.(data.slice(at, at + length))
      at += length
    }
    this.input = data.slice(at)
  }
  async #poll() {
    if (!this.open || this.busy) return
    this.busy = true
    try {
      if (!this.pending && (this.queued || Date.now() - this.wrote > 12000)) {
        const bytes = this.#packet()
        if (bytes.length) this.active = Date.now()
        const seq = ++this.sent
        const cipher = await crypto.subtle.encrypt(params(this.side, seq), this.keys.key, bytes)
        this.pending = [seq, encode(new Uint8Array(cipher))]
      }
      if (!this.open) return
      const request = [this.keys.id, this.side, this.received]
      if (this.pending) request.push(...this.pending)
      else if (this.received > this.ack) request.push(true)
      const controller = (this.abort = new AbortController())
      const timer = setTimeout(() => controller.abort(), 7000)
      let packets
      try {
        const response = await fetch(endpoint, {
          method: 'POST', body: JSON.stringify(request), credentials: 'omit', redirect: 'error',
          referrerPolicy: 'no-referrer', cache: 'no-store', signal: controller.signal,
        })
        if (!response.ok) throw Error('Relay unavailable')
        packets = await response.json()
      } finally {
        clearTimeout(timer)
      }
      if (!this.open) return
      this.ack = this.received
      if (this.pending) this.wrote = Date.now()
      this.pending = null
      if (this.closing && !this.queued) return this.#finish()
      if (!Array.isArray(packets) || packets.length > 4) return this.#finish()
      for (const [seq, payload] of packets) {
        if (!this.open || seq !== this.received + 1 || typeof payload !== 'string' || payload.length > 65600) return this.#finish()
        const data = await crypto.subtle.decrypt(params(1 - this.side, seq), this.keys.key, decode(payload))
        this.heard = Date.now()
        this.received = seq
        this.#consume(new Uint8Array(data))
      }
      this.failures = 0
      if (Date.now() - this.heard > 50000) return this.#finish()
    } catch (error) {
      if (error.name === 'OperationError' || ++this.failures >= 4) return this.#finish()
    } finally {
      this.busy = false
      const idle = Date.now() - this.active
      this.#schedule(this.failures ? 400 * this.failures : this.queued ? 0 : idle < 2500 ? 160 : idle < 12000 ? 550 : 1200)
    }
  }
}
