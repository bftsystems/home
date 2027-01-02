// Exercise the browser transport with the platform Web Crypto implementation.
// The in-memory queue has the same packet / acknowledgement contract as /v1.
import assert from 'node:assert/strict'
import { setTimeout as pause } from 'node:timers/promises'
import { offerKey, relayKeys, RelayChannel } from './relay.js'

const a = await offerKey()
const b = await offerKey()
const left = await relayKeys(a, b.publicKey)
const right = await relayKeys(b, a.publicKey)
assert.equal(left.id, right.id)
assert.equal(left.id.length, 43)
assert.equal(left.key.extractable, false)
assert.equal(a.privateKey.extractable, false)
assert.notEqual((await relayKeys(await offerKey(), b.publicKey)).id, left.id)
await assert.rejects(relayKeys(a, 'malformed'))
await assert.rejects(relayKeys(a, a.publicKey))

const waitFor = async (condition) => {
  for (let i = 0; i < 200; i++) {
    if (condition()) return
    await pause(30)
  }
  assert.fail('Timed out waiting for relay delivery')
}
const original = globalThis.fetch
const sent = [new Map(), new Map()]
const channels = [new RelayChannel(left, 0), new RelayChannel(right, 1)]
const received = [[], []]
let modified = false
let lostReply = true
let retries = 0
const message = new TextEncoder().encode('Test message for one seat')
const large = new Uint8Array(112000).fill(17)
try {
  globalThis.fetch = async (url, request) => {
    assert.equal(request.credentials, 'omit')
    assert.equal(request.referrerPolicy, 'no-referrer')
    assert.equal(request.method, 'POST')
    assert.equal(new URL(url).search, '')
    const [id, side, ack, seq, data] = JSON.parse(request.body)
    assert.equal(id, left.id)
    if (data) {
      assert(!Buffer.from(data, 'base64url').includes(message))
      if (sent[side].has(seq)) {
        assert.equal(sent[side].get(seq), data)
        retries++
      }
      sent[side].set(seq, data)
      if (lostReply) {
        lostReply = false
        throw Error('Simulated lost HTTP response')
      }
    }
    const packets = [...sent[1 - side]].filter(([n]) => n > ack).slice(0, 4)
    if (modified && side === 1 && packets.length) {
      const bytes = Buffer.from(packets[0][1], 'base64url')
      bytes[0] ^= 1
      packets[0][1] = bytes.toString('base64url')
    }
    return Response.json(packets)
  }
  channels.forEach((channel, i) => {
    channel.on('data', (bytes) => received[i].push(bytes))
    channel.start()
  })
  channels[0].send(message)
  channels[0].send(large)
  channels[0].send(message)
  channels[1].send(message)
  await waitFor(() => received[0].length && received[1].length === 3 && retries)
  assert.deepEqual(received, [[message], [message, large, message]])
  modified = true
  channels[0].send(message)
  await waitFor(() => channels[1].closed)
  assert.equal(received[1].length, 3)
  console.log('PASS encrypted relay, fresh keys, lost response, ordered large messages and invalid packet rejection')
} finally {
  for (const channel of channels) channel.close()
  await waitFor(() => channels.every((channel) => channel.closed))
  globalThis.fetch = original
}
