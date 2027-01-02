import { peerOptions } from './connection.js'
import { stackCard, concealed } from './stack.js'
import { Host, games, dropSavedGame } from './host.js'
import { changes, stepLabel } from './events.js'
import { version, available, engineUrl } from './release.js'
import { loadPeer } from './net.js?friends=2'
import { btn, el, iconBtn } from './text.js'
import { still, named } from './over.js'
import * as cards from './cards.js'

// This is deliberately an allow-list. Never send the engine's view, prompts,
// private zones, log, deck lists, hidden identities, answers or seating tickets.

export function publicFrame(v) {
  const blockers = new Set((v.combatAssignments || []).map((b) => b.blockerId).filter(Boolean))
  const names = new Map(v.players.map((p) => [p.id, p.name]))
  return {
    turn: v.turn,
    step: v.step,
    active: names.get(v.activePlayerId),
    players: v.players.map((p) => ({
      name: p.name,
      life: p.life,
      status: p.status,
      commander: Object.values(p.commanderDamage || {})
        .filter((x) => Number.isFinite(x) && x > 0)
        .sort((a, b) => b - a),
      board: v.zones
        .filter((z) => z.ownerId === p.id && ['battlefield', 'command', 'graveyard'].includes(z.zone))
        .flatMap((z) =>
          (z.cards || []).map((c) => ({
            name: concealed(c) ? '' : c.identity?.name || '',
            zone: z.zone,
            tapped: !!c.tapped,
            attacking: !!c.isAttacking,
            blocking: blockers.has(c.id),
            stats:
              !concealed(c) && z.zone === 'battlefield' && c.power != null && c.toughness != null && c.types?.includes('Creature')
                ? c.power + '/' + c.toughness
                : '',
            damage: c.damage || 0,
            counters: Object.entries(c.counters || {})
              .filter(([, x]) => typeof x === 'number')
              .map(([k, n]) => n + ' ' + k)
              .join(', '),
          })),
        ),
    })),
    stack: v.stack.filter((s) => !s.isCasting).map((s) => stackCard(s)?.identity.name || 'Face down'),
  }
}
function render(f, over, events = []) {
  const names = new Set()
  const people = f.players.map((p) => {
    const groups = ['battlefield', 'command', 'graveyard'].map((z) => {
      const list = p.board.filter((c) => c.zone === z)
      if (!list.length) return null
      if (z === 'graveyard')
        return el(
          'details',
          {},
          el('summary', {}, 'Graveyard · ' + list.length),
          list.map((c) => btn(c.name || 'Face down', () => c.name && over.inspect(named(c.name)))),
        )
      return el(
        'div.results',
        {},
        list.map((c) => {
          if (c.name) names.add(c.name)
          return el(
            'button.bench-card',
            { type: 'button', onclick: () => c.name && over.inspect(named(c.name)) },
            c.name ? still(named(c.name)) : 'Face down',
            el('b', {}, c.name),
            el(
              'small',
              {},
              [
                z === 'command' && 'Commander',
                c.stats,
                c.attacking && 'Attacking',
                c.blocking && 'Blocking',
                c.tapped && 'Tapped',
                c.damage && c.damage + ' damage',
                c.counters,
              ]
                .filter(Boolean)
                .join(' · '),
            ),
          )
        }),
      )
    })
    return el(
      'section.view-seat' + (p.name === f.active ? '.on-turn' : ''),
      {},
      el('h3', {}, p.name + ' · ' + p.life + ' life' + (p.status === 'playing' ? '' : ' · ' + p.status)),
      p.commander?.length ? el('small', {}, 'Commander damage by source · ' + p.commander.map((n) => n + '/21').join(' · ')) : null,
      groups,
    )
  })
  cards.want([...names].map((name) => ({ name })))
  return el(
    'div',
    {},
    el('h3', {}, f.turn ? 'Turn ' + f.turn + ' · ' + (f.active || '') + ' · ' + stepLabel(f.step) : 'Opening hands'),
    events.length > 0 &&
      el(
        'div.board-events',
        {},
        events.slice(0, 4).map((s) => el('span', {}, s)),
        events.length > 4 &&
          el(
            'details',
            {},
            el('summary', {}, '+' + (events.length - 4) + ' more'),
            events.slice(4).map((s) => el('p', {}, s)),
          ),
      ),
    f.stack.length
      ? el(
          'section.view-seat',
          {},
          el('b', {}, 'Stack · next to resolve first'),
          el(
            'ol',
            {},
            f.stack
              .slice()
              .reverse()
              .map((name) => el('li', {}, name)),
          ),
        )
      : null,
    people,
  )
}
function panel(over, title, cleanup) {
  const main = el('div.bench-body'),
    status = el('p', { role: 'status' }),
    tools = el('div.bench-tabs')
  const close = () => {
    cleanup?.()
    shut()
  }
  const shut = over.dialog('workbench', el('div.bench', {}, el('header', {}, el('h2', {}, title), iconBtn('close', 'Close', close)), status, tools, main), {
    dismiss: close,
    label: title,
  })
  return { main, status, tools, close }
}
export async function historyDialog(over, carry, refresh) {
  const p = panel(over, 'Saved games & replays')
  let all = await games()
  const search = el('input', { type: 'search', placeholder: 'Player, deck or format', 'aria-label': 'Find saved games', oninput: () => draw() })
  const kind = el(
    'select',
    { 'aria-label': 'Game status', onchange: () => draw() },
    el('option', { value: 'all' }, 'All games'),
    el('option', { value: 'active' }, 'In progress'),
    el('option', { value: 'done' }, 'Finished'),
  )
  p.tools.append(search, kind)
  const draw = () => {
    const q = search.value.toLowerCase().trim()
    const rows = all.filter(
      (g) =>
        (kind.value === 'all' || g.finished === (kind.value === 'done')) &&
        [g.table.mode, g.table.mode === 'sixty' ? 'Casual' : '', ...g.table.seats.flatMap((s) => [s.name, s.deck?.title])].join(' ').toLowerCase().includes(q),
    )
    p.status.textContent = rows.length
      ? 'Stored on this device. Replays show the public board.'
      : all.length
        ? 'No matching games.'
        : 'Your games will appear here after your first move.'
    p.main.replaceChildren(
      ...rows.map((g) => {
        const current = !g.version || g.version === version
        const label = g.table.seats.map((s) => s.name).join(' vs ')
        return el(
          'section.view-seat',
          {},
          el('h3', {}, label),
          el('p', {}, g.table.seats.map((s) => s.deck?.title || 'Deck').join(' · ')),
          g.finished && g.winner && el('p.good', {}, 'Winner · ' + (g.table.seats[Number(String(g.winner).replace('player-', ''))]?.name || 'Unknown')),
          el(
            'p',
            {},
            new Date(g.at).toLocaleString() +
              ' · ' +
              g.table.mode +
              ' · Turn ' +
              g.turn +
              ' · ' +
              (g.finished ? 'Finished' : 'In progress') +
              (current ? '' : available(g.version) ? ' · Different engine' : ' · Engine unavailable'),
          ),
          el(
            'div.row',
            {},
            !current && available(g.version) &&
              btn('Open matching engine', () => location.assign(engineUrl(g.version, '#games')), { kind: 'main' }),
            current && !g.finished &&
              btn(
                'Resume',
                () => {
                  p.close()
                  carry(g)
                },
                { kind: 'main' },
              ),
            current && btn('Replay', () => replay(over, g)),
            btn('Delete', async () => {
              if (!confirm('Permanently delete ' + label + ' and its replay?')) return
              await dropSavedGame(g.table.saveId || 'current')
              await refresh()
              all = await games()
              draw()
            }),
          ),
        )
      }),
    )
  }
  draw()
}
function replay(over, g) {
  let host,
    timer,
    pos = 0,
    previous,
    stopped = false
  const frames = [],
    p = panel(over, 'Match replay', () => {
      stopped = true
      clearInterval(timer)
      host?.close()
    })
  p.status.textContent = 'Replaying saved decisions…'
  const range = el('input', { type: 'range', min: 0, max: 0, value: 0, 'aria-label': 'Replay position', oninput: (e) => jump(+e.target.value) })
  const moments = []
  const jump = (k) => {
    pause()
    show(k)
  }
  const turn = el('select', { 'aria-label': 'Jump to turn', onchange: () => jump(+turn.value) })
  const highlights = el(
    'select',
    {
      'aria-label': 'Jump to event',
      onchange: () => {
        if (highlights.value) jump(+highlights.value)
      },
    },
    el('option', { value: '' }, 'Key moments'),
  )
  const speed = el(
    'select',
    {
      'aria-label': 'Replay speed',
      onchange: () => {
        if (timer) {
          pause()
          run()
        }
      },
    },
    ...[0.5, 1, 2, 4].map((v) => el('option', { value: v, selected: v === 1 }, v + '×')),
  )
  const show = (k) => {
    if (!frames.length) return
    pos = Math.max(0, Math.min(k, frames.length - 1))
    range.value = pos
    turn.value = String(frames.findIndex((f) => f.turn === frames[pos].turn))
    highlights.value = moments[pos].length ? String(pos) : ''
    p.main.replaceChildren(render(frames[pos], over, moments[pos]))
    p.status.textContent = 'Board ' + (pos + 1) + ' of ' + frames.length + ' · public cards only'
  }
  const pause = () => {
    clearInterval(timer)
    timer = null
    play.lastChild.textContent = 'Play'
  }
  function run() {
    play.lastChild.textContent = 'Pause'
    timer = setInterval(() => (pos + 1 < frames.length ? show(pos + 1) : pause()), 1100 / Number(speed.value))
  }
  const play = btn('Play', () => {
    if (timer) return pause()
    if (pos === frames.length - 1) show(0)
    run()
  })
  const finish = () => {
    if (stopped) return
    stopped = true
    queueMicrotask(() => host.close())
    range.max = Math.max(0, frames.length - 1)
    frames.forEach((f, i) => {
      if (!i || f.turn !== frames[i - 1].turn) turn.append(el('option', { value: i }, f.turn ? 'Turn ' + f.turn : 'Setup'))
      const events = changes(frames[i - 1], f)
      moments.push(events)
      if (events.length) highlights.append(el('option', { value: i }, 'T' + f.turn + ' · ' + events[0] + (events.length > 1 ? ' +' + (events.length - 1) : '')))
    })
    highlights.disabled = highlights.options.length < 2
    p.tools.replaceChildren(
      btn('Previous', () => jump(pos - 1)),
      play,
      btn('Next', () => jump(pos + 1)),
      range,
      turn,
      highlights,
      speed,
    )
    if (!frames.length) p.status.textContent = 'No recorded moves.'
    else show(0)
  }
  host = new Host(
    { ...g.table, journal: g.journal.slice() },
    {
      readOnly: true,
      frame: (v) => {
        if (stopped) return
        const f = publicFrame(v),
          s = JSON.stringify(f)
        if (s !== previous) {
          frames.push(f)
          previous = s
        }
      },
      caughtUp: finish,
      message: (_, m) => {
        if (m.kind === 'prompt') finish()
      },
      busy: (n) => {
        if (n != null) p.status.textContent = 'Rebuilding match · ' + Math.round(n * 100) + '%'
      },
      crash: (e) => {
        host.close()
        p.status.textContent = e.message
      },
    },
  )
  host.start()
}

// Sharing is independent of player seats. Only the host can issue or revoke a link.
export async function shareBoard(game) {
  if (game.broadcast) return game.broadcast.link
  const Peer = await loadPeer()
  if (game.dead) return
  const id = 'th-watch-' + crypto.randomUUID()
  const peer = new Peer(id, peerOptions())
  const watchers = new Set()
  const link = engineUrl(version, '#watch=' + id)
  const feed = (game.broadcast = {
    link,
    get count() {
      return [...watchers].filter((c) => c.open).length
    },
    stop() {
      if (game.broadcast !== feed) return
      game.broadcast = null
      for (const c of watchers) c.close()
      watchers.clear()
      peer.destroy()
    },
    send(v) {
      if (!watchers.size) return
      const f = publicFrame(v)
      for (const c of watchers) if (c.open) c.send(f)
    },
  })
  peer.on('connection', (c) => {
    if (watchers.size >= 8) return c.close()
    watchers.add(c)
    const update = () => feed.changed?.()
    const line = c.peerConnection
    const remove = () => {
      clearTimeout(deadline)
      if (!watchers.delete(c)) return
      line?.removeEventListener('connectionstatechange', check)
      c.close()
      update()
    }
    let deadline = setTimeout(remove, 30000)
    function check() {
      if (['closed', 'failed'].includes(line.connectionState)) return remove()
      if (!c.open) return
      clearTimeout(deadline)
      if (line.connectionState === 'disconnected') deadline = setTimeout(remove, 6000)
    }
    line?.addEventListener('connectionstatechange', check)
    c.on('data', (msg) => {
      if (msg === 'leave') remove()
    })
    c.on('open', () => {
      clearTimeout(deadline)
      if (!watchers.has(c) || game.broadcast !== feed) return c.close()
      update()
      if (game.view) c.send(publicFrame(game.view))
    })
    c.on('close', remove)
    c.on('error', remove)
  })
  return new Promise((resolve, reject) => {
    peer.on('open', () => resolve(link))
    peer.on('error', (e) => {
      feed.stop()
      reject(e)
    })
  })
}
export async function watch(over, id) {
  if (!/^th-watch-[a-f0-9-]{36}$/.test(id)) return
  let peer,
    retry,
    attempts = 0,
    closed = false
  let channel, lastFrame
  const leave = () => {
    closed = true
    clearTimeout(retry)
    if (channel?.open) channel.send('leave')
    peer?.destroy()
  }
  window.addEventListener('pagehide', leave, { once: true })
  const p = panel(over, 'Spectator view', () => {
    window.removeEventListener('pagehide', leave)
    leave()
    history.replaceState(null, '', engineUrl(version))
  })
  p.status.textContent = 'Connecting to the table…'
  try {
    const Peer = await loadPeer()
    if (closed) return
    peer = new Peer('th-player-' + crypto.randomUUID(), peerOptions())
    function lost() {
      if (closed || retry) return
      if (attempts >= 4) {
        p.status.textContent = 'Broadcast unavailable. Ask the host for an active link.'
        p.tools.replaceChildren(
          btn('Reconnect', () => {
            attempts = 0
            connect()
          }),
        )
        return
      }
      p.status.textContent = 'Connection lost · Retrying…'
      retry = setTimeout(() => {
        retry = null
        connect()
      }, 1000 * ++attempts)
    }
    function connect() {
      if (closed) return
      p.tools.replaceChildren()
      if (peer.destroyed || peer.disconnected) {
        if (!peer.destroyed) peer.reconnect()
        else {
          p.status.textContent = 'Reload to reconnect to this table.'
        }
        return
      }
      const old = channel
      const c = (channel = peer.connect(id, { reliable: true }))
      old?.close()
      const line = c.peerConnection
      line?.addEventListener('connectionstatechange', () => {
        if (channel === c && ['disconnected', 'failed', 'closed'].includes(line.connectionState)) lost()
      })
      c.on('data', (f) => {
        try {
          if (channel !== c || closed) return
          clearTimeout(retry)
          retry = null
          attempts = 0
          p.main.replaceChildren(render(f, over, changes(lastFrame, f)))
          lastFrame = f
          p.status.textContent = 'Live · Public board only'
        } catch {
          lost()
        }
      })
      c.on('close', () => {
        if (channel === c) lost()
      })
      c.on('error', () => {
        if (channel === c) lost()
      })
    }
    peer.on('error', lost)
    peer.on('open', connect)
  } catch {
    p.status.textContent = 'Could not load the connection service.'
  }
}
