import { offerKey, relayKeys, RelayChannel } from './relay.js'
import { peerOptions } from './connection.js'
import { version, engineUrl } from './release.js'
import { samePool } from './sideboard.js'
import { checkDeck, reasonFor } from './compat.js'
// Playing with friends. One browser hosts the table and runs the engine; the
// others only see what their seat may see. PeerJS introduces the browsers to
// each other, then WebRTC or an encrypted HTTPS fallback carries the game.
import { key } from './cards.js'
import { clean } from '../decks.js'
import { newSeed } from './host.js'

const prefix = 'tidehall-3-'
const alphabet = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789'
const random = (n) => Array.from(crypto.getRandomValues(new Uint8Array(n)), (v) => alphabet[v % 32]).join('')
export const validCode = (c) => /^[A-HJ-NP-Z2-9]{6}$/.test(c)
export const tidyCode = (c) => {
  // Extract only the code. Never navigate to a pasted address.
  const input = String(c || '').trim()
  return (input.match(/#table=([a-z0-9]{6})$/i)?.[1] || input)
    .toUpperCase()
    .replace(/[^A-Z0-9]/g, '')
}
export const inviteLink = (code) => engineUrl(version, '#table=' + code)
const trim = (v, n) =>
  String(v ?? '')
    .replace(/[\u0000-\u001f\u007f\u202a-\u202e\u2066-\u2069]/g, '')
    .trim()
    .slice(0, n)

let library = null
export const loadPeer = () =>
  (library ||= new Promise((resolve, reject) => {
    if (window.Peer) return resolve(window.Peer)
    const s = document.createElement('script')
    s.src = new URL('../peerjs.min.js', import.meta.url).href
    s.onload = () => resolve(window.Peer)
    s.onerror = () => {
      library = null
      reject(Error('Could not load the online play files. Check your connection.'))
    }
    document.head.append(s)
  }))

/** One connection. Messages are compressed and always arrive in order. */
class Wire {
  /** onFaint(true) says the other side went quiet, onFaint(false) that it is back. */
  constructor(conn, onMessage, onClose, onFaint) {
    this.conn = conn
    this.out = Promise.resolve()
    this.in = Promise.resolve()
    this.heard = performance.now()
    conn.on('data', (d) => {
      this.heard = performance.now()
      this.in = this.in.then(async () => {
        try {
          const bytes = d instanceof ArrayBuffer ? new Uint8Array(d) : ArrayBuffer.isView(d) ? new Uint8Array(d.buffer, d.byteOffset, d.byteLength) : null
          if (!bytes || bytes.length > 3e6) return
          const text = await new Response(new Blob([bytes]).stream().pipeThrough(new DecompressionStream('deflate-raw'))).text()
          const m = text.length < 2e7 && JSON.parse(text)
          if (m && typeof m === 'object') onMessage(m)
        } catch (e) {
          console.debug('Dropped a message', e)
        }
      })
    })
    this.lost = () => this.#gone(onClose)
    // An authenticated goodbye may share a relay packet with the last message.
    conn.on('close', () => this.in.then(this.lost))
    conn.on('error', this.lost)
    // A closed laptop lid never says goodbye. The browser notices after some
    // seconds, but only in the state of the whole connection, not PeerJS's.
    const line = conn.peerConnection
    line?.addEventListener('connectionstatechange', () => {
      const s = line.connectionState
      if (s === 'failed' || s === 'closed') this.lost()
      else if (!this.closed && s !== 'connecting' && s !== 'new') {
        const faint = s === 'disconnected'
        if (faint !== !!this.faint) onFaint?.((this.faint = faint))
      }
    })
  }
  #gone(tell) {
    if (this.closed) return
    this.closed = true
    try {
      this.conn.close()
    } catch {
      /* already closed */
    }
    tell()
  }
  send(m) {
    this.out = this.out
      .then(async () => {
        if (this.closed || !this.conn.open) return
        const bytes = new Uint8Array(await new Response(new Blob([JSON.stringify(m)]).stream().pipeThrough(new CompressionStream('deflate-raw'))).arrayBuffer())
        if (!this.closed && this.conn.open) this.conn.send(bytes)
      })
      .catch(this.lost)
    return this.out
  }
  /** Hangs up once everything already said has gone out. */
  close() {
    this.out = this.out
      .then(() => new Promise((r) => setTimeout(r, 150)))
      .finally(() => {
        this.closed = true
        try {
          this.conn.close()
        } catch {
          /* already closed */
        }
      })
  }
}

const reasons = {
  'peer-unavailable': 'No table with that code is open right now.',
  network: 'Cannot reach the meeting service. Check your connection.',
  'server-error': 'The meeting service is not answering. Try again in a minute.',
  'socket-error': 'The connection to the meeting service dropped.',
  'browser-incompatible': 'This browser cannot connect to other players.',
}

// Use PeerJS offers only to introduce the two browsers' ephemeral public
// keys. No game data goes over the signaling service.
const relayTag = 'tidehall-https-1'
function signal(peer, id, metadata) {
  const conn = peer.connect(id, { reliable: true, serialization: 'binary', metadata: { relay: relayTag, ...metadata } })
  if (!conn) throw Error('Meeting service unavailable')
  setTimeout(() => conn.close(), 8000)
}

/** The host's side of an online table. */
export class RoomHost {
  /** on: { change, error, status, ask } */
  constructor({ name, mode, deck, code, seats }, on) {
    this.on = on
    this.mode = mode
    this.code = validCode(code) ? code : random(6)
    this.seats = seats || [{ id: 'host', name, kind: 'host', deck }]
    this.wires = new Map()
    this.relays = new Set()
    this.offers = 0
    this.state = 'opening'
    this.questions = new Map()
    this.#connect()
  }
  get max() {
    return this.mode === 'commander' ? 4 : 2
  }
  async #connect(tries = 0) {
    let Peer
    try {
      Peer = await loadPeer()
    } catch (e) {
      return this.#fail(e.message)
    }
    if (this.dead) return
    const peer = (this.peer = new Peer(prefix + this.code, peerOptions()))
    const current = () => !this.dead && this.peer === peer
    let registered = false
    let attempts = 0
    const watch = () => {
      clearTimeout(this.timeout)
      this.timeout = setTimeout(() => {
        if (!current() || peer.open) return
        if (registered) peer.disconnect()
        else this.#fail('The meeting service is taking too long. Check your connection and try again.')
      }, 20000)
    }
    watch()
    peer.on('open', () => {
      if (!current()) return
      clearTimeout(this.timeout)
      clearTimeout(this.retryTimer)
      registered = true
      attempts = 0
      this.state = 'open'
      this.reason = ''
      if (this.session) this.#presence(true)
      else this.on.status?.('')
      this.on.change?.()
    })
    peer.on('connection', (conn) => {
      if (!current()) return conn.close()
      if (conn.metadata?.relay !== relayTag) return this.#greet(conn)
      setTimeout(() => conn.close(), 8000)
      if (this.offers + this.relays.size >= 8 || !/^th-player-[A-Z2-9]{24}$/.test(conn.peer)) return
      this.#answerRelay(peer, conn)
    })
    peer.on('disconnected', () => {
      if (!current() || peer.destroyed || !registered) return
      // A broker outage stops new joins. Keep existing game channels alive
      // and re-register the same code, including after repeated outages.
      clearTimeout(this.timeout)
      clearTimeout(this.retryTimer)
      this.state = 'reconnecting'
      this.on.change?.()
      this.retryTimer = setTimeout(() => {
        if (!current() || peer.destroyed || !peer.disconnected) return
        watch()
        peer.reconnect()
      }, Math.min(10000, 1500 * ++attempts))
    })
    peer.on('error', (e) => {
      // Once registered, PeerJS follows a broker failure with disconnected.
      // A single guest's WebRTC error must not take the host offline.
      if (!current() || registered) return
      clearTimeout(this.timeout)
      if (e.type === 'unavailable-id' && tries < 25) {
        // After a reload the service holds on to the old code for a moment.
        this.peer = null
        peer.destroy()
        this.on.status?.('Opening your table again…')
        this.retryTimer = setTimeout(() => !this.dead && this.#connect(tries + 1), 2500)
        return
      }
      this.#fail(reasons[e.type] || 'Could not open the table online.')
    })
  }
  async #answerRelay(peer, conn) {
    this.offers++
    try {
      const offer = conn.metadata.offer
      const ours = await offerKey()
      const keys = await relayKeys(ours, offer)
      if (this.dead || this.peer !== peer || !peer.open) return
      signal(peer, conn.peer, { offer, answer: ours.publicKey })
      const relay = new RelayChannel(keys, 0)
      this.relays.add(relay)
      this.#greet(relay)
      relay.start()
    } catch {
      // A malformed offer must not affect other players.
    } finally {
      this.offers--
    }
  }
  #stopTimers() {
    clearTimeout(this.timeout)
    clearTimeout(this.retryTimer)
  }
  #fail(text) {
    if (this.dead) return
    this.state = 'failed'
    this.reason = text
    this.on.change?.()
    this.on.error?.(text)
  }
  retry() {
    if (this.dead || this.state !== 'failed') return
    this.#stopTimers()
    const old = this.peer
    this.peer = null
    old?.destroy()
    this.state = 'opening'
    this.#connect()
    this.on.change?.()
  }
  #greet(conn) {
    if (conn.relay) conn.onFinish = () => this.relays.delete(conn)
    let seat = null
    let burst = 0,
      since = Date.now()
    const wire = new Wire(
      conn,
      (m) => {
        if (this.dead) return
        if (Date.now() - since > 1500) {
          since = Date.now()
          burst = 0
        }
        // Answers always count: a dropped one would leave the whole table waiting.
        if (++burst > 60 && m.t !== 'a') return
        if (!seat) {
          if (m.t !== 'hello' || !/^[A-Z2-9]{24}$/.test(m.ticket || '')) return wire.close()
          if (m.version !== version) {
            wire.send({ t: 'no', text: 'Different rules versions. Both players should reload Tidehall, then join again.' })
            return wire.close()
          }
          seat = this.seats.find((s) => s.ticket === m.ticket)
          if (!seat) {
            if (this.session || this.seats.length >= this.max) {
              wire.send({ t: 'no', text: this.session ? 'That game has already started.' : 'That table is full.' })
              return wire.close()
            }
            seat = { id: random(8), name: trim(m.name, 22) || 'Friend', kind: 'friend', ticket: m.ticket, deck: null }
            this.seats.push(seat)
          }
          clearTimeout(quiet)
          const old = this.wires.get(seat.id)
          this.wires.set(seat.id, wire)
          old?.close()
          seat.relay = !!conn.relay
          seat.here = true
          seat.faint = false
          if (!this.session) {
            seat.deck = null
            seat.check = null
          }
          if (this.session) this.#rejoin(seat)
          else this.#lobby()
          this.on.change?.()
          return
        }
        if (this.wires.get(seat.id) === wire) this.#hear(seat, m)
      },
      () => {
        clearTimeout(quiet)
        if (!seat || this.wires.get(seat.id) !== wire || this.dead) return
        this.wires.delete(seat.id)
        if (this.voices?.has(seat.id)) this.voice(seat.id, '')
        seat.here = seat.faint = false
        this.#silent(seat)
        if (this.session) this.#presence()
        else {
          // Give a friend whose phone slept a moment before freeing the seat.
          seat.leftAt = Date.now()
          this.#lobby()
        }
        this.on.change?.()
      },
      (faint) => {
        if (!seat || this.wires.get(seat.id) !== wire || this.dead) return
        seat.faint = faint
        if (faint) this.#silent(seat)
        if (this.session) this.#presence()
        else this.on.change?.()
      },
    )
    // The guest may still be trying other routes. Give it time to open
    // the channel, then require a prompt hello.
    const timeout = () => !seat && wire.close()
    let quiet = setTimeout(timeout, 25000)
    conn.on('open', () => {
      clearTimeout(quiet)
      if (!seat && !wire.closed) quiet = setTimeout(timeout, conn.relay ? 15000 : 5000)
    })
  }
  voice(id, peer) {
    this.voices ||= new Map()
    if (/^th-talk-[a-f0-9-]{36}$/.test(peer)) this.voices.set(id, peer)
    else this.voices.delete(id)
    const list = this.seats.filter((s) => this.voices.has(s.id)).map((s) => ({ name: s.name, id: this.voices.get(s.id) }))
    this.hearVoice?.(list)
    this.broadcast({ t: 'roster', list })
  }
  #hear(seat, m) {
    if (m.t === 'voice' && this.session) return this.voice(seat.id, m.id)
    if (m.t === 'hi') this.wires.get(seat.id)?.send({ t: 'hi' })
    else if ((m.t === 'deck' || m.t === 'unready') && !this.session) {
      const request = (seat.check = {})
      seat.deck = null
      seat.problem = ''
      this.update()
      if (m.t === 'unready') return
      const fail = (why) => {
        if (seat.check !== request || this.session) return
        seat.problem = why
        this.wires.get(seat.id)?.send({ t: 'rejected', why })
        this.update()
      }
      try {
        const deck = { ...clean(m.deck), prints: cleanPrints(m.deck.prints) }
        if (seat.pool && !samePool(seat.pool, deck)) return fail('Only cards from the previous game can be used during sideboarding.')
        checkDeck(deck, this.mode)
          .then((report) => {
            if (this.session || seat.check !== request || !seat.here) return
            if (!report.ok) return fail(reasonFor(report))
            seat.deck = deck
            this.update()
          })
          .catch(() => fail('Host could not verify the rules. Please check again.'))
      } catch {
        fail('The host could not read that deck.')
      }
    } else if (m.t === 'name' && !this.session) {
      seat.name = trim(m.name, 22) || seat.name
      this.#lobby()
      this.on.change?.()
    } else if (m.t === 'leave') {
      this.wires.get(seat.id)?.close()
      this.wires.delete(seat.id)
      if (!this.session) return this.remove(seat.id)
      seat.here = false
      seat.left = true
      this.#silent(seat)
      this.on.note?.(`${seat.name} left the table.`)
      this.session.concede(this.at(seat))
      this.#presence()
    } else if (m.t === 'chat') {
      const text = trim(m.text, 240)
      if (!text) return
      this.session?.on.chat(seat.name, text)
      this.broadcast({ t: 'chat', from: seat.name, text })
    } else if (m.t === 'reply') {
      this.questions.get(m.id)?.(seat.id, m.yes === true)
    } else if (this.session) {
      const at = this.at(seat)
      if (m.t === 'a') {
        if (!this.session.answer(at, m.id, m.o, m.auto === true)) this.session.host.resend(at)
      } else if (m.t === 'concede') this.session.concede(at)
      else if (m.t === 'undo') this.session.undo(at)
    }
  }
  at(seat) {
    return this.session.seats.findIndex((s) => s.id === seat.id)
  }
  #seatList() {
    return this.seats.map((s) => ({
      id: s.id,
      name: s.name,
      kind: s.kind,
      here: s.kind === 'friend' ? !!s.here : true,
      title: s.deck?.title || '',
      leaders: (s.deck?.leaders || []).slice(0, 2),
      size: s.deck ? s.deck.main.length + s.deck.leaders.length : 0,
    }))
  }
  #lobby() {
    for (const s of this.seats)
      if (s.kind === 'friend') this.wires.get(s.id)?.send({ t: 'lobby', version, you: s.id, mode: this.mode, seats: this.#seatList(), round: this.round, pool: s.pool })
  }
  /** Something about my own seat or the computer players changed. */
  update() {
    this.rev = (this.rev || 0) + 1
    this.#lobby()
    this.on.change?.()
  }
  addBot(name, deck) {
    if (this.seats.length < this.max) this.seats.push({ id: random(8), name, kind: 'bot', deck })
    this.update()
  }
  remove(id) {
    const s = this.seats.find((s) => s.id === id)
    if (!s || s.kind === 'host') return
    this.seats = this.seats.filter((x) => x !== s)
    const w = this.wires.get(id)
    this.wires.delete(id)
    w?.send({ t: 'no', text: 'The host removed you from the table.' })
    w?.close()
    this.update()
  }
  get ready() {
    return this.seats.length > 1 && this.seats.every((s) => s.deck?.main.length && (s.kind !== 'friend' || (s.here && !s.faint)))
  }
  /** The seats in the shape the engine host wants. */
  tableSeats() {
    return this.seats.map((s) => ({ id: s.id, ticket: s.ticket, name: s.name, kind: { host: 'local', friend: 'remote', bot: 'bot' }[s.kind], deck: s.deck }))
  }
  // ---- once the game is on ----
  attach(session) {
    this.session = session
    for (const s of this.seats) if (s.kind === 'friend') this.#start(s)
    this.#presence(true)
  }
  #start(s) {
    this.wires.get(s.id)?.send({
      t: 'start', version,
      seat: this.at(s),
      own: s.deck,
      seats: this.session.seats.map((x) => ({ name: x.name, kind: x.kind, title: x.deck?.title || '' })),
    })
  }
  #rejoin(seat) {
    this.#start(seat)
    this.session.host.resend(this.at(seat))
    this.on.note?.(`${seat.name} is back.`)
    this.#presence()
    this.wires.get(seat.id)?.send({ t: 'away', names: this.away })
  }
  /** Tells everyone who is missing, when that changed. */
  #presence(again = false) {
    const gone = this.seats.filter((s) => s.kind === 'friend' && (!s.here || s.faint) && !s.left)
    const away = gone.map((s) => s.name)
    if (!again && away.join() === this.away?.join()) return
    this.away = away
    this.on.status?.(away.length ? `Waiting for ${away.join(' and ')} to reconnect…` : '', {
      label: 'Play on without them',
      run: () => {
        for (const s of gone) {
          s.left = true
          this.session.concede(this.at(s))
        }
        this.#presence()
      },
    })
    this.broadcast({ t: 'away', names: away })
  }
  /** Nobody should wait for the vote of someone who is not there. */
  #silent(seat) {
    for (const reply of [...this.questions.values()]) reply(seat.id, true)
  }
  deliver(seat, m) {
    const s = this.session.seats[seat]
    this.wires.get(s.id)?.send({ t: 'm', m })
  }
  broadcast(m) {
    for (const w of this.wires.values()) w.send(m)
  }
  /** Asks everyone else at the table. Someone who is away does not count. */
  agree(text, seat) {
    const asker = this.session.seats[seat]
    const id = random(6)
    return new Promise((resolve) => {
      const waiting = new Set()
      const done = (yes) => {
        clearTimeout(timer)
        this.questions.delete(id)
        this.broadcast({ t: 'asked', id })
        this.on.asked?.()
        resolve(yes)
      }
      const reply = (who, yes) => {
        if (!waiting.delete(who)) return
        if (!yes) done(false)
        else if (!waiting.size) done(true)
      }
      const timer = setTimeout(() => done(false), 40000)
      this.questions.set(id, reply)
      for (const s of this.seats) {
        if (s.id === asker.id || s.kind === 'bot') continue
        if (s.kind === 'host') {
          waiting.add(s.id)
          this.on.ask(text).then((yes) => reply(s.id, yes))
        } else if (this.wires.has(s.id) && !s.faint) {
          waiting.add(s.id)
          this.wires.get(s.id).send({ t: 'ask', id, text })
        }
      }
      if (!waiting.size) done(true)
    })
  }
  /** Back to the seats, with everyone still here. */
  again(board = false) {
    this.round = board ? random(8) : null
    this.voices?.clear()
    this.session = null
    this.seats = this.seats.filter((s) => s.here || !s.left)
    for (const s of this.seats) {
      s.left = false
      s.pool = board ? s.deck : null
      if (s.kind === 'friend') {
        s.deck = null
        s.check = null
      }
    }
    this.broadcast({ t: 'again' })
    this.update()
  }
  close() {
    if (this.dead) return
    this.dead = true
    this.#stopTimers()
    this.broadcast({ t: 'bye' })
    for (const wire of this.wires.values()) if (wire.conn.relay) wire.close()
    setTimeout(() => this.relays.forEach((relay) => relay.close()), 500)
    const { peer } = this
    setTimeout(() => peer?.destroy(), 500)
  }
  suspend() {
    this.dead = true
    this.#stopTimers()
    this.relays.forEach((relay) => relay.close())
    this.peer?.destroy()
  }
}
const cleanPrints = (p) => {
  const out = {}
  for (const [name, v] of Object.entries(p || {}).slice(0, 400))
    if (Array.isArray(v) && /^[a-z0-9_-]{2,8}$/i.test(v[0]) && /^[\w.★†/-]{1,10}$/.test(v[1])) out[name.slice(0, 200)] = [v[0], v[1]]
  return out
}

/** A friend's side: the lobby first, then the session the table screen uses. */
export class Guest {
  /** on: { lobby, start, error, status, again, ended } */
  constructor(code, name, on) {
    this.code = code
    this.name = name
    this.on = on
    const key = 'th2:ticket:' + code
    try {
      this.ticket = localStorage.getItem(key) || random(24)
      localStorage.setItem(key, this.ticket)
    } catch {
      this.ticket = random(24)
    }
    this.tries = 0
    const wake = () => document.hidden || this.#wake()
    document.addEventListener('visibilitychange', wake)
    addEventListener('online', wake)
    this.unhook = () => {
      document.removeEventListener('visibilitychange', wake)
      removeEventListener('online', wake)
    }
    this.#connect()
  }
  /** After sleep or a change of network a connection can be dead without knowing it. */
  #wake() {
    const { wire } = this
    if (this.dead) return
    if (this.timer) {
      clearTimeout(this.timer)
      this.timer = 0
      this.#connect()
    } else if (wire && this.linked) {
      const asked = performance.now()
      wire.send({ t: 'hi' })
      setTimeout(() => this.wire === wire && wire.heard < asked && wire.lost(), wire.conn.relay ? 8000 : 3500)
    }
  }
  async #connect() {
    let Peer
    try {
      Peer = await loadPeer()
    } catch (e) {
      if (!this.seen) {
        this.close()
        return this.on.error(e.message)
      }
      return this.#again(e.message)
    }
    if (this.dead) return
    const peer = (this.peer = new Peer('th-player-' + random(24), peerOptions()))
    const host = prefix + this.code
    let met = false
    let offered = false
    let ours = null
    const current = () => !this.dead && this.peer === peer
    const blocked = 'Could not connect to the host. Ask the host to refresh Tidehall and keep the table open, then try again.'
    const timeout = () => {
      if (current() && !this.linked) this.#again(met ? blocked : reasons.network)
    }
    const fallback = async () => {
      if (offered || !current() || this.linked || this.wire?.conn.open || !peer.open) return
      offered = true
      this.#status('Trying an encrypted relay…')
      try {
        ours = await offerKey()
        if (current() && !this.linked && !this.wire?.conn.open) signal(peer, host, { offer: ours.publicKey })
      } catch {
        // Leave the direct attempt alive until its normal timeout.
      }
    }
    this.timeout = setTimeout(timeout, 20000)
    peer.on('error', (e) => {
      if (!current() || this.linked || this.wire?.conn.relay) return
      if (met && e.type === 'webrtc') return fallback()
      this.#again(reasons[e.type] || (met ? blocked : reasons.network))
    })
    peer.on('connection', async (conn) => {
      setTimeout(() => conn.close(), 8000)
      const data = conn.metadata
      if (!current() || !ours || conn.peer !== host || data?.relay !== relayTag || data.offer !== ours.publicKey) return
      try {
        const keys = await relayKeys(ours, data.answer)
        if (!current() || !ours || this.linked || this.wire?.conn.open) return
        ours = null
        const old = this.wire
        const relay = new RelayChannel(keys, 1)
        attach(relay)
        old?.close()
        relay.start()
      } catch {
        // Ignore invalid replies and retain any direct connection.
      }
    })
    const attach = (conn) => {
      const wire = new Wire(
        conn,
        (m) => {
          if (this.dead || this.wire !== wire) return
          if ((m.t === 'lobby' || m.t === 'start') && m.version !== version) {
            this.close()
            this.on.error('Different rules versions. Both players should reload Tidehall, then join again.')
            return
          }
          if (!this.linked) {
            this.linked = true
            this.tries = 0
            clearTimeout(this.timeout)
            clearTimeout(this.fallbackTimer)
            this.#status('')
          }
          this.#hear(m)
        },
        () => {
          if (this.dead || this.wire !== wire) return
          if (!this.linked && !conn.relay && !welcomed) return fallback()
          const was = this.linked
          this.linked = false
          this.#again(was ? 'The connection dropped.' : blocked)
        },
        (faint) => {
          if (this.dead || this.wire !== wire) return
          this.#status(faint ? 'Connection lost. Reconnecting…' : '')
          // A fresh connection is quicker than waiting for this one to give up.
          if (faint) setTimeout(() => wire.faint && this.wire === wire && wire.lost(), 4000)
        },
      )
      this.wire = wire
      let welcomed = false
      conn.on('open', () => {
        if (this.dead || this.wire !== wire) return
        welcomed = true
        clearTimeout(this.fallbackTimer)
        wire.send({ t: 'hello', version, ticket: this.ticket, name: this.name })
        if (!this.started) this.deck = null
        if (this.started) this.restoreVoice?.()
      })
    }
    peer.on('open', () => {
      if (!current() || met) return
      met = true
      const conn = peer.connect(host, { reliable: true, serialization: 'binary' })
      if (!conn) return this.#again(reasons.network)
      attach(conn)
      this.fallbackTimer = setTimeout(fallback, 4000)
    })
  }
  #again(reason) {
    if (this.dead) return
    // Retire the attempt before destroy() can emit close/error events.
    clearTimeout(this.timeout)
    clearTimeout(this.fallbackTimer)
    if (this.wire?.conn.relay) this.wire.close()
    const old = this.peer
    this.peer = this.wire = null
    this.linked = false
    old?.destroy()
    if (this.seen && !this.started) {
      this.deck = null
      this.on.change?.()
    }
    if (!this.seen && this.tries >= 1) {
      this.close()
      return this.on.error(reason)
    }
    this.tries++
    if (this.tries > 150) {
      this.close()
      return this.on.error('The table could not be reached again.')
    }
    this.#status(this.seen ? 'Connection lost. Reconnecting…' : 'Looking for the table…')
    clearTimeout(this.timer)
    this.timer = setTimeout(
      () => {
        this.timer = 0
        if (!this.dead) this.#connect()
      },
      Math.min(this.tries > 40 ? 10000 : 6000, 700 * this.tries),
    )
  }
  #status(text) {
    this.on.status?.(text)
    this.session?.on?.status(text)
  }
  #hear(m) {
    if (m.t === 'roster' && Array.isArray(m.list)) {
      const list = m.list
        .slice(0, 4)
        .filter((v) => /^th-talk-[a-f0-9-]{36}$/.test(v?.id))
        .map((x) => ({ id: x.id, name: trim(x.name, 22) }))
      this.hearVoice?.(list)
      return
    }
    if (m.t === 'rejected') {
      this.deck = null
      this.on.change?.()
      this.on.status(trim(m.why, 240))
      return
    }
    if (m.t === 'lobby') {
      this.seen = true
      this.on.lobby(m)
    } else if (m.t === 'start') {
      this.seen = true
      if (this.session) return
      this.started = true
      this.session = new GuestSession(this, m)
      this.on.start(this.session)
    } else if (m.t === 'no') {
      this.close()
      this.on.error(trim(m.text, 200))
    } else if (m.t === 'bye') {
      this.close()
      this.on.ended('The host closed the table.')
    } else if (m.t === 'again') {
      this.started = false
      this.deck = null
      this.session = null
      this.on.again()
    } else this.session?.hear(m)
  }
  unready() {
    this.preparing = null
    this.deck = null
    this.wire?.send({ t: 'unready' })
  }
  async confirmDeck(deck, mode) {
    // Never publish an old deck check after editing, reconnecting or leaving.
    const wire = this.wire
    if (!wire || !this.linked || this.dead || this.started) return null
    const request = (this.preparing = {})
    const report = await checkDeck(deck, mode)
    if (this.preparing !== request || wire !== this.wire || !this.linked || this.dead || this.started) return null
    this.preparing = null
    if (report.ok) this.setDeck(deck)
    return report
  }
  setDeck(deck, missing = []) {
    this.deck = deck
    this.missing = missing
    const { title, main, leaders, side, planes, schemes, tokens, prints, copies } = deck
    this.wire?.send({
      t: 'deck',
      deck: { title, main, leaders, side: side || [], planes: planes || [], schemes: schemes || [], tokens: tokens || [], prints, copies },
      missing,
    })
  }
  setName(name) {
    this.name = name
    this.wire?.send({ t: 'name', name })
  }
  close(say = false) {
    if (this.dead) return
    if (say) this.wire?.send({ t: 'leave' })
    this.dead = true
    this.unhook()
    clearTimeout(this.fallbackTimer)
    if (this.wire?.conn.relay) this.wire.close()
    clearTimeout(this.timeout)
    clearTimeout(this.timer)
    const { peer } = this
    setTimeout(() => peer?.destroy(), 400)
  }
}
class GuestSession {
  constructor(guest, { seat, seats, own }) {
    if (own) {
      try {
        guest.own = guest.deck = { ...clean(own), prints: cleanPrints(own.prints) }
      } catch {
        /* Older hosts can omit the deck. */
      }
    }
    this.guest = guest
    seat = Number.isInteger(seat) && seat >= 0 && seat < 8 ? seat : 0
    this.seats = (Array.isArray(seats) ? seats : [])
      .slice(0, 8)
      .map((s, i) => ({
        name: trim(s.name, 26) || 'Player',
        kind: i === seat ? 'local' : s.kind === 'bot' ? 'bot' : 'remote',
        deck: { title: trim(s.title, 80) },
      }))
    if (this.seats[seat] && (guest.deck || guest.own)) this.seats[seat].deck = guest.deck || guest.own
    if (this.seats[seat]) this.seats[seat].prints = new Map(Object.entries(this.seats[seat].deck.prints || {}).map(([name, p]) => [key(name), p]))
    this.locals = [seat]
    this.online = true
    this.early = []
  }
  listen(on) {
    this.on = on
    for (const m of this.early.splice(0)) this.hear(m)
  }
  hear(m) {
    if (!this.on) return this.early.push(m)
    if (m.t === 'm' && m.m && typeof m.m === 'object') {
      if (m.m.kind === 'state' && m.m.state?.gameView) this.turn = m.m.state.gameView.turn
      this.on.message(this.locals[0], m.m)
    } else if (m.t === 'waiting') this.on.waiting(/^player-\d$/.test(m.who) ? m.who : null)
    else if (m.t === 'chat') {
      if (m.from !== this.seats[this.locals[0]].name) this.on.chat(trim(m.from, 26), trim(m.text, 240))
    } else if (m.t === 'note') this.on.note(trim(m.text, 200))
    else if (m.t === 'busy') this.on.busy(m.p === null ? null : Math.max(0, Math.min(1, Number(m.p) || 0)))
    else if (m.t === 'away') this.on.status(m.names?.length ? `Waiting for ${m.names.map((n) => trim(n, 26)).join(' and ')} to reconnect…` : '')
    else if (m.t === 'ask') this.guest.on.ask(trim(m.text, 200), m.id).then((yes) => this.guest.wire?.send({ t: 'reply', id: m.id, yes }))
    else if (m.t === 'asked') this.guest.on.asked?.(m.id)
  }
  answer(seat, id, o, auto) {
    this.guest.wire?.send({ t: 'a', id, o, auto })
    return true
  }
  concede() {
    this.guest.wire?.send({ t: 'concede' })
  }
  canUndo() {
    return (this.turn || 0) > 0
  }
  async undo() {
    this.guest.wire?.send({ t: 'undo' })
    return 'asked'
  }
  chat(text) {
    this.on.chat(this.seats[this.locals[0]].name, text)
    this.guest.wire?.send({ t: 'chat', text })
  }
  leave() {
    this.guest.close(true)
  }
}
export { newSeed }
