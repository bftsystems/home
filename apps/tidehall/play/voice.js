import { peerOptions } from './connection.js'
// Opt-in voice. Only IDs announced over the current game connection may call.
// Audio stays in WebRTC streams, never in the saved game or spectator feed.
import { loadPeer } from './net.js?friends=2'
import { btn, el, iconBtn } from './text.js'

export class Voice {
  constructor(session, over) {
    this.over = over
    this.session = session
    this.calls = new Map()
    this.muted = new Set()
    this.volumes = new Map()
    this.people = []
    this.update = () => {}
    const connection = session.room || session.guest
    this.connection = connection
    connection.restoreVoice = () => {
      if (this.stream && this.peer?.open) this.announce(this.peer.id)
    }
    connection.hearVoice = (list) => this.roster(list)
    this.stop = () => this.leave()
    window.addEventListener('pagehide', this.stop)
  }
  announce(id) {
    if (this.session.room) this.session.room.voice('host', id)
    else this.session.guest.wire?.send({ t: 'voice', id })
  }
  async join() {
    if (this.pending || this.stream) return
    this.pending = true
    this.update()
    try {
      const stream = await navigator.mediaDevices.getUserMedia({ audio: { echoCancellation: true, noiseSuppression: true }, video: false })
      if (this.dead || !this.pending) {
        stream.getTracks().forEach((t) => t.stop())
        return
      }
      this.stream = stream
      for (const track of stream.getAudioTracks())
        track.onended = () => {
          if (this.stream === stream) this.leave()
        }
      const Peer = await loadPeer()
      if (!this.stream || this.dead) return
      const peer = (this.peer = new Peer('th-talk-' + crypto.randomUUID(), peerOptions()))
      peer.on('open', (id) => {
        if (peer !== this.peer) return
        this.announce(id)
        this.update()
      })
      peer.on('error', (e) => {
        if (peer !== this.peer) return
        this.over.toast('Voice connection failed. Leave voice and try again.')
        if (e.type !== 'peer-unavailable') this.leave()
      })
      peer.on('call', (c) => {
        if (!this.people.some((x) => x.id === c.peer) || this.calls.has(c.peer) || !this.stream) return c.close()
        this.connect(c)
        c.answer(this.stream)
      })
    } catch {
      this.leave()
      this.over.toast('Microphone unavailable. Check browser permission and try again.')
    } finally {
      this.pending = false
      this.update()
    }
  }
  connect(c) {
    const a = document.createElement('audio')
    a.autoplay = true
    a.muted = this.muted.has(c.peer)
    a.volume = this.volumes.get(c.peer) ?? 1
    this.calls.set(c.peer, { c, a })
    c.on('stream', (s) => {
      a.srcObject = s
      a.play().catch(() => this.over.toast('Open Voice and enable audio playback.'))
      this.update()
    })
    const remove = () => {
      a.pause()
      a.srcObject = null
      if (this.calls.get(c.peer)?.c === c) this.calls.delete(c.peer)
      this.update()
    }
    c.on('close', remove)
    c.on('error', remove)
  }
  roster(list) {
    this.people = list
    for (const [id, { c }] of this.calls) if (!list.some((x) => x.id === id)) c.close()
    const peer = this.peer
    if (peer && this.stream)
      setTimeout(() => {
        if (peer !== this.peer) return
        for (const { id } of this.people)
          if (peer.id < id && !this.calls.has(id)) {
            const c = peer.call(id, this.stream)
            if (c) this.connect(c)
          }
      }, 500)
    this.update()
  }
  show() {
    const area = el('div'),
      close = () => {
        this.update = () => {}
        shut()
      }
    const shut = this.over.dialog(
      'workbench',
      el('div.bench.simple', {}, el('header', {}, el('h2', {}, 'Voice chat'), iconBtn('close', 'Close', close)), area),
      {
        label: 'Voice chat',
        dismiss: close,
      },
    )
    this.update = () => {
      const track = this.stream?.getAudioTracks()[0]
      area.replaceChildren(
        el(
          'p',
          {},
          track
            ? 'Voice stays on when you close this panel. Leave voice to stop the microphone.'
            : 'Only players who join voice can hear you. Spectators never receive audio.',
        ),
        el(
          'div.row',
          {},
          track
            ? btn(track.enabled ? 'Mute my mic' : 'Unmute my mic', () => {
                track.enabled = !track.enabled
                this.update()
              })
            : btn(this.pending ? 'Connecting…' : 'Join voice', () => this.join(), { kind: 'main', disabled: this.pending }),
          track &&
            btn('Enable playback', () => {
              for (const { a } of this.calls.values()) a.play().catch(() => {})
            }),
          (track || this.pending) && btn('Leave voice', () => this.leave()),
        ),
        ...this.people
          .filter((x) => x.id !== this.peer?.id)
          .map(({ id, name }) =>
            el(
              'div.row',
              {},
              name,
              this.calls.has(id) &&
                el('input', {
                  type: 'range',
                  min: 0,
                  max: 100,
                  value: Math.round((this.volumes.get(id) ?? 1) * 100),
                  'aria-label': 'Volume for ' + name,
                  oninput: (e) => {
                    const value = Number(e.target.value) / 100
                    this.volumes.set(id, value)
                    const call = this.calls.get(id)
                    if (call) call.a.volume = value
                  },
                }),
              this.calls.has(id)
                ? btn(this.muted.has(id) ? 'Unmute' : 'Mute', () => {
                    const { a } = this.calls.get(id)
                    a.muted = !a.muted
                    if (a.muted) this.muted.add(id)
                    else this.muted.delete(id)
                    this.update()
                  })
                : ' · In voice',
            ),
          ),
      )
    }
    this.update()
  }
  leave() {
    this.pending = false
    if (this.peer) this.announce('')
    this.stream?.getTracks().forEach((t) => t.stop())
    this.stream = null
    for (const { c, a } of this.calls.values()) {
      c.close()
      a.pause()
      a.srcObject = null
    }
    this.calls.clear()
    this.peer?.destroy()
    this.peer = null
    this.update()
  }
  destroy() {
    this.dead = true
    this.leave()
    this.connection.hearVoice = null
    this.connection.restoreVoice = null
    window.removeEventListener('pagehide', this.stop)
  }
}
