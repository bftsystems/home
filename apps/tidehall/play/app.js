import { workshop } from './studio.js'
import { sideboard, samePool } from './sideboard.js'
import { checkDeck, reasonFor, strict } from './compat.js'
import { historyDialog, watch } from './viewer.js'
import { version, archived, available, engineUrl } from './release.js'
// The first page: pick who you play with, pick decks, sit down.
import { $, el, btn, iconBtn, icon, read, save, plural, whose } from './text.js'
import { Over } from './over.js'
import { openLibrary, newDeck, deckSheet, boxOf, coverage } from './library.js?home=2'
import * as lib from './decklib.js'
import { prepare, blocker, files } from './engine.js'
import { savedGame } from './host.js'
import { HostSession } from './session.js'
import { GameScreen } from './game.js'
import { RoomHost, Guest, validCode, tidyCode, inviteLink } from './net.js?friends=2'
import { savedRelay, setRelay } from './connection.js'
import * as sfx from './sfx.js'

const app = $('#app')
const welcome = $('.welcome', app)
const quick = $('#start-quick', welcome)
const quickHint = $('small', quick)
const quickDefault = quickHint.textContent
const over = new Over($('#over'))
const old = read('th:name')
const state = {
  name: read('th2:name') || (old && old !== 'Player' ? old : ''),
  mode: Object.hasOwn(lib.modes, read('th2:mode')) ? read('th2:mode') : 'commander',
  style: read('th3:style', 'balanced'),
  level: read('th3:level', 'forge'),
  with: read('th2:with', 'computer'),
  decks: {},
  profiles: Object.fromEntries(Object.keys(lib.modes).map((m) => [m, []])),
  foes: Object.fromEntries(Object.keys(lib.modes).map((m) => [m, [null]])),
  locals: Object.fromEntries(Object.keys(lib.modes).map((m) => [m, [{ name: '', deck: null }]])),
  code: '',
  joinError: '',
}
let room = null // hosting
let guest = null // visiting
let lobby = null // what the host told us
let game = null
let share = 0
let resume = null
let homeReady = false
let dealing = false

const name = () => state.name || (room || state.with === 'friends' ? 'Host' : state.with === 'here' ? 'Player 1' : 'You')
const mine = () => state.decks[state.mode]
const seatsMax = () => (state.mode === 'commander' ? 4 : 2)

// ---- can this browser do it? ---------------------------------------------------
/** The rules engine needs a page that is sealed off from others. The service
    worker adds that, so the very first visit loads once more to pick it up. */
async function seal() {
  if (!('serviceWorker' in navigator) || !/^https?:$/.test(location.protocol)) return
  try {
    const mine = await navigator.serviceWorker.register(new URL('../sw.js', import.meta.url), {
      scope: new URL('../', import.meta.url).pathname,
      updateViaCache: 'none',
    })
    if (self.crossOriginIsolated) return sessionStorage.removeItem('th2:sealing')
    const tries = Number(sessionStorage.getItem('th2:sealing')) || 0
    if (tries >= 2) return
    // The rest of Studio Shelf has a service worker too; wait for this one.
    const worker = mine.installing || mine.waiting || mine.active
    await new Promise((done) => {
      const look = () => /^(?:activated|redundant)$/.test(worker.state) && done()
      worker.addEventListener('statechange', look)
      setTimeout(done, 8000)
      look()
    })
    sessionStorage.setItem('th2:sealing', tries + 1)
    if (mine.active) {
      location.reload()
      await new Promise(() => {})
    }
  } catch (e) {
    console.warn('Service worker:', e)
  }
}
const excuse = () => {
  const why = blocker()
  if (!why) return ''
  return why === 'old'
    ? 'This browser is too old to run the rules. Chrome 119, Firefox 120, Safari 18.2 or anything newer can. You can still join a friend’s table here.'
    : 'This window cannot run the rules, which can happen in private browsing. Try a normal window. You can still join a friend’s table here.'
}

// ---- drawing ---------------------------------------------------------------------
const nameField = (value, set, label) =>
  el('input.seat-name', {
    type: 'text',
    value,
    maxLength: 22,
    placeholder: label,
    'aria-label': label,
    autocomplete: 'off',
    onchange: (e) => set(e.target.value.trim()),
  })

function seat({ who, deck, box, note, buttons = [], cls = '' }) {
  return el(
    'section.seat' + (cls ? '.' + cls : ''),
    {},
    box || (deck ? boxOf(deck) : el('div.deck-box.shut', {}, el('div.sleeve'))),
    el(
      'div.seat-words',
      {},
      typeof who === 'string' ? el('b', {}, who) : who,
      el('p', {}, deck?.title || note || ''),
      deck && note ? el('small', {}, note) : null,
      el('div.seat-acts', {}, buttons),
    ),
  )
}
const small = (label, fn) => el('button.link', { type: 'button', onclick: fn }, label)

async function changeDeck(current, keep) {
  if (guest && keep === useMine) {
    guest.unready()
    draw()
  }
  const deck = await openLibrary(over, { mode: state.mode })
  if (!deck) return
  keep(deck)
  draw()
}
const useMine = (deck) => {
  state.decks[state.mode] = deck
  lib.keepDeck(state.mode, deck)
  if (room) {
    room.seats.find((s) => s.kind === 'host').deck = deck
    room.update()
  }
  if (guest) guest.unready()
}
const setName = (v) => {
  state.name = v
  save('th2:name', v)
  if (room) {
    room.seats[0].name = name()
    room.update()
  }
  guest?.setName(state.name || 'Friend')
}

const boarding = () => room?.round || lobby?.round
async function swapCards() {
  const id = boarding(),
    source = mine()
  guest?.unready()
  draw()
  const deck = await sideboard(over, source, state.mode)
  if (!deck || boarding() !== id || source !== mine() || game) return
  state.decks[state.mode] = deck
  if (room) {
    room.seats[0].deck = deck
    room.update()
  }
  draw()
}
function mySeat(extra = '') {
  const own = seat({
    who: nameField(state.name, setName, 'Your name'),
    deck: mine(),
    note: boarding() ? 'Rematch · ' + (mine()?.side?.length || 0) + ' in sideboard' : extra,
    buttons: boarding()
      ? [
          small('Sideboard', swapCards),
          room &&
            small('Allow new decks', () => {
              room.again()
              draw()
            }),
        ]
      : [
          small('Change deck', () => changeDeck(mine(), useMine)),
          mine() &&
            small('Look inside', async () => {
              if (guest) guest.unready()
              const got = await deckSheet(over, mine(), state.mode, { choose: 'Done' })
              if (got === 'switch') return changeDeck(mine(), useMine)
              if (got && got !== 'changed') useMine(got)
              draw()
            }),
        ],
    cls: 'mine',
  })
  const deck = mine(),
    mode = state.mode
  if (deck) {
    const message = el('small.check-message', { role: 'status' }, 'Checking cards…')
    own.querySelector('.seat-words p').after(message)
    const lock = (text) => {
      if (!own.isConnected) return
      message.textContent = text
      const action = app.querySelector('button.deal,button.confirm-ready')
      if (action) action.disabled = true
      message.append(
        ' ',
        small('Review deck', () => review(deck, useMine)),
      )
    }
    checkDeck(deck, mode)
      .then((rep) => {
        if (!rep.ok) return lock('Change required')
        message.textContent = 'Cards checked'
        message.classList.add('good')
      })
      .catch(() => lock('Check unavailable'))
  }
  return own
}

const levels = [
  ['practice', 'Practice'],
  ['tactical', 'Tactical'],
  ['forge', 'Forge AI'],
]
function opponentLevel(label, profile) {
  return el(
    'select.seat-level',
    {
      'aria-label': 'Difficulty for ' + label,
      onchange: (e) => {
        profile.level = e.target.value
      },
    },
    [['', 'Use table difficulty'], ...levels].map(([value, title]) => el('option', { value, selected: profile.level === value }, title)),
  )
}
function computerSeats() {
  const profiles = state.profiles[state.mode]
  const foes = state.foes[state.mode]
  return foes.map((deck, i) =>
    seat({
      who: foes.length > 1 ? 'Computer ' + (i + 1) : 'Computer',
      deck,
      note: deck ? '' : 'A surprise deck',
      buttons: [
        small('Choose its deck', () => changeDeck(deck, (d) => (foes[i] = d))),
        deck && small('Surprise me', () => ((foes[i] = null), draw())),
        foes.length > 1 && small('Remove', () => (foes.splice(i, 1), profiles.splice(i, 1), draw())),
        (foes.length > 1 || profiles[i]?.level) && opponentLevel('Computer ' + (i + 1), (profiles[i] ||= {})),
      ],
    }),
  )
}
const addSeat = (label, fn) =>
  el('button.seat.empty', { type: 'button', onclick: fn }, el('div.deck-box.shut', {}, el('div.sleeve', {}, icon('plus', 30))), el('span', {}, label))

function training() {
  const pick = (label, k, values) =>
    el(
      'label',
      {},
      label,
      el(
        'select',
        {
          'aria-label': label,
          onchange: (e) => {
            state[k] = e.target.value
            save('th3:' + k, state[k])
          },
        },
        values.map(([v, t]) => el('option', { value: v, selected: state[k] === v }, t)),
      ),
    )
  return el(
    'div.options-line',
    {},
    pick('Difficulty', 'level', levels),
    pick('Strategy', 'style', [
      ['balanced', 'Balanced'],
      ['aggressive', 'Aggressive'],
      ['control', 'Control'],
      ['ramp', 'Big mana'],
    ]),
  )
}
function setWith(who) {
  state.with = who
  save('th2:with', who)
  draw()
}

function focusSetup() {
  const setup = $('#setup', app)
  if (!setup) return
  setup.focus({ preventScroll: true })
  setup.scrollIntoView({ block: 'start' })
}

function quickPlay() {
  if (guest || room || game || dealing) return
  if (!mine()) return over.toast('Please wait for the deck to load.')
  if (state.with !== 'computer') setWith('computer')
  return deal(true)
}

function friends() {
  setWith('friends')
  focusSetup()
}

async function showBuilder() {
  const deck = await newDeck(over, state.mode)
  if (deck === 'switch') return changeDeck(mine(), useMine)
  if (!deck) return
  useMine(deck)
  draw()
  focusSetup()
}

async function showDecks() {
  guest?.unready()
  if (guest) draw()
  const deck = await openLibrary(over, { mode: state.mode, title: 'Decks' })
  if (deck) {
    useMine(deck)
    draw()
  }
}

quick.addEventListener('click', quickPlay)
$('#start-friends', welcome).addEventListener('click', friends)
$('#start-builder', welcome).addEventListener('click', showBuilder)
$('#start-collection', welcome).addEventListener('click', showCollection)
$('#start-games', welcome).addEventListener('click', showGames)
$('.setup-link', welcome).addEventListener('click', (event) => {
  event.preventDefault()
  focusSetup()
})

function draw() {
  if (game) return
  const { mode } = state
  const choose = (list, current, set, label) =>
    el(
      'div.segments',
      { role: 'group', 'aria-label': label },
      list.map(([k, t, i]) =>
        el('button' + (current === k ? '.on' : ''), { type: 'button', 'aria-pressed': current === k, onclick: () => set(k) }, i && icon(i, 19), t),
      ),
    )
  const setMode = (m) => {
    if (room || guest) return
    state.mode = m
    save('th2:mode', m)
    draw()
    ensureDeck()
  }
  const max = seatsMax()
  let seats = [],
    action = null,
    side = null
  const no = excuse()
  if (!room && !guest) {
    for (const b of welcome.querySelectorAll('button')) b.disabled = !homeReady || dealing
    quick.disabled ||= !mine() || !!no
    if (!dealing) {
      quick.removeAttribute('aria-busy')
      quickHint.textContent = homeReady && no ? 'Browser not supported' : quickDefault
    }
  }
  if (guest) {
    ;({ seats, action, side } = guestView())
  } else if (state.with === 'friends') {
    if (room) ({ seats, action, side } = hostView())
    else {
      seats = [mySeat()]
      side = el(
        'div.join',
        {},
        el(
          'section',
          {},
          el('h3', {}, 'Open a table'),
          el('p', {}, `Get a link to send to ${mode !== 'commander' ? 'a friend' : 'up to three friends'}. They open it and sit down.`),
          btn('Open a table', openRoom, { kind: 'main', disabled: !!no || !mine() || !homeReady }),
          no && el('p.warn', {}, no),
        ),
        el(
          'form',
          {
            onsubmit: (e) => {
              e.preventDefault()
              visit(tidyCode(e.target.elements.code.value))
            },
          },
          el('h3', {}, 'Join a friend'),
          el('p', {}, 'Enter their six-character code or paste their invite link.'),
          el(
            'div.row',
            {},
            el('input', {
              name: 'code',
              type: 'text',
              maxLength: 512,
              oninput: (e) => {
                const field = e.target
                if (field.value.includes('#')) field.value = tidyCode(field.value)
                state.code = field.value
                state.joinError = ''
                field.form.querySelector('[role="alert"]')?.remove()
              },
              placeholder: 'ABC234',
              'aria-label': 'Table code',
              autocapitalize: 'characters',
              autocomplete: 'off',
              spellcheck: false,
              value: state.code,
            }),
            btn('Join', null, { type: 'submit', disabled: !homeReady }),
          ),
          state.joinError && el('p.warn', { role: 'alert' }, state.joinError),
        ),
      )
    }
  } else if (state.with === 'here') {
    const people = state.locals[mode]
    seats = [
      mySeat(),
      ...people.map((p, i) =>
        seat({
          who: nameField(p.name, (v) => (p.name = v), 'Player ' + (i + 2)),
          deck: p.deck,
          note: p.deck ? '' : 'No deck yet',
          buttons: [
            small(p.deck ? 'Change deck' : 'Choose a deck', () => changeDeck(p.deck, (d) => (p.deck = d))),
            people.length > 1 && small('Remove', () => (people.splice(i, 1), draw())),
          ],
        }),
      ),
    ]
    if (people.length + 1 < max) seats.push(addSeat('Add a player', () => (people.push({ name: '', deck: null }), draw())))
    action = dealButton(!no && people.every((p) => p.deck))
    side = el('p.aside', {}, no || 'One screen, passed around. Your hand is covered while someone else has the device.')
  } else {
    seats = [mySeat(), ...computerSeats()]
    if (state.foes[mode].length + 1 < max) seats.push(addSeat('Add another opponent', () => (state.foes[mode].push(null), draw())))
    action = dealButton(!no)
    if (no) side = el('p.aside.warn', {}, no)
  }
  app.replaceChildren(
    el(
      'header.top',
      {},
      el('a.brand', { href: '../../tidehall/' }, el('img', { src: 'compass.svg', alt: '', width: 34, height: 34 }), 'Tidehall'),
      el(
        'nav',
        {},
        !boarding() && btn('Decks', showDecks, {}, 'library'),
        btn('How to play', help, {}, 'book'),
      ),
    ),
    el(
      'main',
      {},
      room || guest ? el('div.scene-top.low', {}, el('h1', {}, 'The table is set')) : welcome,
      archived && !room && !guest
        ? el('section.resume', {},
            el('p', {}, 'Using an earlier Forge build for saved games.'),
            btn('Use latest engine', () => location.assign(location.pathname)),
          )
        : null,
      resume && !room && !guest
        ? el(
            'section.resume',
            {},
            el(
              'p',
              {},
              el('b', {}, resume.turn > 0 ? `Turn ${resume.turn}` : 'A game'),
              ` with ${resume.table.seats
                .filter((s, i) => i)
                .map((s) => s.name)
                .join(', ')} is waiting for you.`,
            ),
            el(
              'div.row',
              {},
              btn('Dismiss', () => ((resume = null), draw())),
              btn('Carry on', carryOn, { kind: 'main', disabled: !!no }),
            ),
          )
        : null,
      el(
        'section.setup',
        { id: 'setup', tabIndex: -1, 'aria-label': 'Game setup' },
        room || guest
          ? null
          : el(
              'div.picks',
              {},
              choose(
                [
                  ['computer', 'The computer', 'computer'],
                  ['friends', 'Friends online', 'people'],
                  ['here', 'This device', 'phone'],
                ],
                state.with,
                setWith,
                'Who you play with',
              ),
              el(
                'select.format',
                { 'aria-label': 'Kind of game', onchange: (e) => setMode(e.target.value) },
                Object.entries(lib.modes).map(([k, m]) => el('option', { value: k, selected: mode === k }, m.name)),
              ),
            ),
        side && (state.with === 'friends' || guest) ? side : null,
        state.with === 'friends' && !room && !guest && el('small.aside', {}, 'If a direct connection fails, Tidehall tries an encrypted relay automatically.'),
        state.with === 'friends' && !room && !guest && small(savedRelay() ? 'Connection settings · Custom relay' : 'Connection settings', connectionSettings),
        el('div.seats', { data: { n: seats.length } }, seats),
        side && !(state.with === 'friends' || guest) ? side : null,
        !guest && (state.with === 'computer' || room?.seats.some((s) => s.kind === 'bot')) && training(),
        action,
        !room && !guest && btn('Rules & engine', () => coverage(over), {}, 'gear'),
      ),
    ),
    el(
      'footer',
      {},
      el('p', {}, el('a', { href: 'open.html' }, 'The open table'), ' has no rules: move any cards you like. It also has Beacon Run, a small game of its own.'),
      el(
        'p',
        {},
        'Tidehall is unofficial Fan Content permitted under the Fan Content Policy. Not approved/endorsed by Wizards. Portions of the materials used are property of Wizards of the Coast. ©Wizards of the Coast LLC.',
      ),
      el(
        'p',
        {},
        'Card pictures and text come from ',
        el('a', { href: 'https://scryfall.com', rel: 'noopener' }, 'Scryfall'),
        '. The rules are played by ',
        el('a', { href: 'https://github.com/Card-Forge/forge', rel: 'noopener' }, 'Forge'),
        '. ',
        el('a', { href: 'NOTICE.txt' }, 'Credits and licenses'),
        '. ',
        el('a', { href: '../../' }, 'Studio Shelf'),
      ),
    ),
  )
}
function showCollection() {
  return workshop(over, mine() || { title: 'Collection', main: [], leaders: [], side: [] }, state.mode, null, 'Collection', true)
}
function showGames() {
  return historyDialog(
    over,
    async (g) => {
      resume = g
      await carryOn()
    },
    async () => {
      resume = await savedGame()
      draw()
    },
  )
}
function dealButton(can) {
  const label = () => (dealing ? (share < 1 ? `Getting the rules ready, ${Math.round(share * 100)}%` : 'Shuffling…') : 'Deal the cards')
  const b = btn(label(), () => deal(), { kind: 'main', disabled: !can || dealing || !mine() })
  b.classList.add('deal')
  b.relabel = () => (b.lastChild.textContent = label())
  dealButton.now = b
  return el('div.go', {}, b)
}

// ---- with friends ------------------------------------------------------------------
function connectionSettings() {
  const saved = savedRelay()
  const input = (type, placeholder, value) =>
    el('input', { type, placeholder, value, required: true, autocomplete: 'off', autocapitalize: 'off', spellcheck: false, maxLength: 1024 })
  const url = input('text', 'turns:relay.example.org:443', saved?.urls)
  const username = input('text', '', saved?.username)
  const credential = input('password', '', saved?.credential)
  const issue = el('p.warn', { role: 'alert' })
  const apply = (server) => {
    try {
      setRelay(server)
    } catch {
      issue.textContent = 'Check the TURN address, credentials and browser storage permissions.'
      return
    }
    shut()
    draw()
    focusSetup()
  }
  const shut = over.dialog(
    'chooser',
    el(
      'div.choose-in',
      {},
      el(
        'form.relay',
        {
          onsubmit: (e) => {
            e.preventDefault()
            apply({ urls: url.value.trim().toLowerCase(), username: username.value.trim(), credential: credential.value })
          },
        },
        el('h2', {}, 'Connection settings'),
        el('p', {}, 'Tidehall automatically tries an encrypted HTTPS relay if a direct game connection fails. Voice and spectators still use WebRTC. You can optionally add a trusted TURN server for this tab.'),
        el('p', {}, 'Use temporary TURN credentials only. Keep API keys private. Invites never include these details.'),
        el('label', {}, 'TURN server', url),
        el('label', {}, 'TURN username', username),
        el('label', {}, 'TURN credential', credential),
        issue,
        el('div.row', {}, btn('Cancel', () => shut()), saved && btn('Remove relay', () => apply(null)), btn('Use relay', null, { kind: 'main', type: 'submit' })),
      ),
    ),
    { dismiss: () => shut(), label: 'Connection settings' },
  )
}

const roomHooks = {
  change: () => draw(),
  error: (t) => over.toast(t, 6000),
  status: (t, way) => (game ? game.status(t, way) : t && over.toast(t)),
  note: (t) => (game ? game.over.toast(t) : over.toast(t)),
  ask: (text) => askTable(text),
  asked: () => settle?.(),
}
function openRoom() {
  if (!mine()) return over.toast('Please wait for the deck to load.')
  state.joinError = ''
  room = new RoomHost({ name: name(), mode: state.mode, deck: mine() }, roomHooks)
  draw()
}
function hostView() {
  const seats = room.seats.map((s, i) =>
    s.kind === 'host'
      ? mySeat()
      : seat({
          who: s.name,
          deck: s.deck,
          note: s.kind === 'bot' ? '' : !s.here || s.faint ? 'Lost the connection' :
            (s.problem ? 'Needs a different deck' : s.deck ? 'Ready' : 'Choosing a deck…') + (s.relay ? ' · Encrypted relay' : ''),
          buttons: [
            !boarding() && s.kind === 'bot' && small('Choose its deck', () => changeDeck(s.deck, (d) => ((s.deck = d), room.update()))),
            small('Remove', () => room.remove(s.id)),
            s.kind === 'bot' && opponentLevel('Computer ' + i, s),
          ],
        }),
  )
  if (room.seats.length < room.max)
    seats.push(
      addSeat('Add a computer player', async () =>
        room.addBot(
          'Computer',
          await lib.surprise(
            state.mode,
            room.seats.map((s) => s.deck?.title),
            state.style,
          ),
        ),
      ),
    )
  if (room.state === 'opening' || room.state === 'reconnecting') {
    const message = room.state === 'opening' ? 'Opening your table…' : 'Reconnecting the table. New players can join when the code returns.'
    const side = el('div.join.open', {}, el('section', {}, el('p', { role: 'status' }, message), btn('Close the table', closeRoom)))
    return { seats, side, action: room.state === 'reconnecting' && dealButton(room.ready) }
  }
  const link = inviteLink(room.code)
  const side =
    room.state === 'failed'
      ? el(
          'div.join',
          {},
          el(
            'section',
            {},
            el('h3', {}, 'The table is not online'),
            el('p', {}, room.reason),
            el(
              'div.row',
              {},
              btn('Close it', closeRoom),
              btn('Try again', () => room.retry(), { kind: 'main' }),
            ),
          ),
        )
      : el(
          'div.join.open',
          {},
          el(
            'section',
            {},
            el('p', {}, 'Send this link to your friends, or tell them the code.'),
            el('output.code', {}, room.code),
            el(
              'div.row',
              {},
              btn(
                'Copy link',
                async () => {
                  try {
                    await navigator.clipboard.writeText(link)
                    over.toast('Link copied.')
                  } catch {
                    prompt('Copy this link', link)
                  }
                },
                {},
                'link',
              ),
              navigator.share &&
                btn(
                  'Share',
                  () => navigator.share({ title: 'Tidehall', text: `Join my table in Tidehall. Code ${room.code}`, url: link }).catch(() => {}),
                  {},
                  'share',
                ),
              btn('Close the table', closeRoom),
            ),
            el('small', {}, 'Keep this page open while you play. Your browser runs the game for everyone.'),
          ),
        )
  return { seats, side, action: room.state === 'failed' ? null : dealButton(room.ready) }
}
function closeRoom() {
  room?.close()
  room = null
  draw()
}
function visit(code) {
  if (room || guest) return
  if (!validCode(code)) {
    state.joinError = 'Enter a six-character table code or paste an invite link.'
    draw()
    $('.join input', app)?.focus()
    return
  }
  state.joinError = ''
  state.code = code
  lobby = null
  guest = new Guest(code, state.name || 'Friend', {
    change: () => draw(),
    lobby: (m) => {
      const first = !lobby
      const mode = Object.hasOwn(lib.modes, m.mode) ? m.mode : 'commander'
      const round = typeof m.round === 'string' ? m.round : null
      if (round && lobby?.round !== round && m.pool) {
        try {
          state.decks[mode] = lib.tidy(m.pool)
        } catch {
          return endVisit('Could not restore your sideboard.')
        }
      }
      lobby = { round, you: m.you, seats: (Array.isArray(m.seats) ? m.seats : []).slice(0, 4) }
      if (state.mode !== mode || first) {
        state.mode = mode
        ensureDeck()
      }
      draw()
    },
    start: (session) => play(session),
    status: (t) => (game ? game.status(t) : t && over.toast(t, 2500)),
    error: (t) => endVisit(t),
    ended: (t) => endVisit(t),
    again: () => {
      leaveGame()
      draw()
    },
    ask: (text) => askTable(text),
    asked: () => settle?.(),
  })
  // Until the host answers, the last deck used is the best guess for pictures.
  guest.own = mine()
  // The code stays in the address, so reloading the page finds the same seat.
  history.replaceState(null, '', '#table=' + code)
  draw()
}
const clearAddress = () => location.hash && history.replaceState(null, '', engineUrl(version))
function endVisit(text) {
  clearAddress()
  guest?.close()
  guest = null
  lobby = null
  state.joinError = text
  leaveGame()
  draw()
  focusSetup()
}
async function review(deck, apply) {
  const got = await deckSheet(over, deck, state.mode)
  if (got === 'switch') return changeDeck(deck, apply)
  if (got && got !== 'changed') apply(got)
  draw()
}
async function sendDeck() {
  if (!guest || !mine()) return
  const who = guest,
    deck = mine()
  try {
    const report = await who.confirmDeck(deck, state.mode)
    if (!report || guest !== who || deck !== mine()) return
    if (!report.ok) return review(deck, useMine)
    draw()
  } catch {
    over.toast('Could not verify this deck. Reconnect and check again.')
  }
}
function guestView() {
  const seats = lobby
    ? lobby.seats.map((s) =>
        s.id === lobby.you
          ? mySeat()
          : seat({
              who: String(s.name || 'Player').slice(0, 26),
              deck: s.size
                ? {
                    title: String(s.title || 'A deck').slice(0, 80),
                    leaders: (Array.isArray(s.leaders) ? s.leaders : []).map((l) => String(l).slice(0, 200)),
                    main: [],
                  }
                : null,
              note: s.size ? '' : 'Choosing a deck…',
              box: s.size && !s.leaders?.length ? el('div.deck-box.shut', {}, el('div.sleeve')) : null,
            }),
      )
    : [mySeat()]
  const host = lobby?.seats[0]?.name
  const ready = guest.deck != null
  const confirm = btn(ready ? 'Not ready' : 'Ready', () => (ready ? (guest.unready(), draw()) : sendDeck()), { kind: 'main', disabled: !mine() || !guest.linked })
  if (!ready) confirm.classList.add('confirm-ready')
  return {
    seats,
    side: el(
      'div.join',
      {},
      el(
        'section',
        {},
        el(
          'p',
          { role: 'status' },
          lobby && !guest.linked
            ? 'Reconnecting to your table…'
            : lobby
              ? `You are at ${whose(String(host).slice(0, 26))} table. Pick your deck. ${String(host).slice(0, 26)} deals when everyone is ready.`
              : `Looking for table ${guest.code}…`,
        ),
        el(
          'div.row',
          {},
          btn('Leave', () => (guest.close(true), endVisit(''))),
        ),
        guest.linked && guest.wire?.conn.relay && el('small', {}, 'Connected through the encrypted relay.'),
      ),
    ),
    action: lobby && el('div.go', {}, confirm),
  }
}
/** Someone wants a take-back. The question goes away by itself when it is settled. */
let settle = null
function askTable(text) {
  settle?.()
  return new Promise((resolve) => {
    const end = (yes) => {
      if (settle !== close) return
      settle = null
      shut()
      resolve(yes)
    }
    const close = (settle = () => end(false))
    const shut = (game?.over || over).dialog(
      'chooser',
      el(
        'div.choose-in',
        {},
        el(
          'div',
          {},
          el('h2', {}, 'A question for the table'),
          el('p', {}, text),
          el(
            'div.acts',
            {},
            btn('No', () => end(false)),
            btn('That’s fine', () => end(true), { kind: 'main' }),
          ),
        ),
      ),
      { label: 'A question for the table' },
    )
  })
}

// ---- playing ---------------------------------------------------------------------------
async function deal(fromQuickPlay = false) {
  if (dealing || game || guest) return
  const no = excuse()
  if (no) return over.toast(no, 7000)
  if (room && !room.ready) return
  dealing = true
  const initialRoom = room
  const revision = room?.rev
  const initialMode = state.mode,
    initialDeck = mine(),
    initialWith = state.with
  const changed = () =>
    room !== initialRoom ||
    room?.rev !== revision ||
    initialMode !== state.mode ||
    initialDeck !== mine() ||
    initialWith !== state.with ||
    guest ||
    (room && !room.ready)
  if (fromQuickPlay) quick.setAttribute('aria-busy', 'true')
  const progress = () => {
    dealButton.now?.relabel()
    if (fromQuickPlay) quickHint.textContent = share < 1 ? 'Loading rules · ' + Math.round(share * 100) + '%' : 'Shuffling…'
  }
  progress()
  for (const button of welcome.querySelectorAll('button')) button.disabled = true
  dealButton.now && (dealButton.now.disabled = true)
  try {
    await prepare((s) => {
      share = s
      progress()
    })
    share = 1
    progress()
    const { mode } = state
    if (changed()) throw Error('The seats changed. Check the table and deal again.')
    let seats
    if (room) seats = room.tableSeats()
    else if (state.with === 'here')
      seats = [
        { name: name(), kind: 'local', deck: mine() },
        ...state.locals[mode].map((p, i) => ({ name: p.name || 'Player ' + (i + 2), kind: 'local', deck: p.deck })),
      ]
    else {
      const used = [mine().title]
      const foes = []
      for (const d of state.foes[mode]) {
        const deck = d || (await lib.surprise(mode, used, state.style))
        used.push(deck.title)
        foes.push({ name: deck.title, kind: 'bot', deck })
      }
      seats = [{ name: name(), kind: 'local', deck: mine() }, ...foes]
    }
    for (const [i, s] of seats.entries()) {
      if (!s.deck) throw Error('Everyone must choose a deck first.')
      const pool = room?.seats.find((p) => p.id === s.id)?.pool
      if (pool && !samePool(pool, s.deck)) throw Error('The rematch must use the cards from the last game.')
      const report = await checkDeck(s.deck, mode)
      if (changed()) throw Error('The table changed. Please check seats and deal again.')
      if (!report.ok) {
        if (s.kind === 'remote') {
          const r = room.seats.find((r) => r.id === s.id)
          r.deck = null
          room.wires.get(s.id)?.send({ t: 'rejected', why: reasonFor(report) })
          room.update()
          throw Error(s.name + ' must repair their deck first.')
        }
        return review(s.deck, (d) => {
          if (!i) useMine(d)
          else if (room) {
            room.seats[i].deck = d
            room.update()
          } else if (s.kind === 'bot') state.foes[mode][i - 1] = d
          else state.locals[mode][i - 1].deck = d
        })
      }
      if (s.kind === 'bot') {
        s.name = s.deck.title.slice(0, 22)
        const profile = room ? room.seats.find((r) => r.id === s.id) : state.profiles[mode][i - 1]
        s.level = profile?.level || state.level
        s.style = state.style
      }
    }
    resume = null
    start({ mode, seats, code: room?.code })
  } catch (e) {
    console.error(e)
    over.toast(e.message || 'The game could not start.', 7000)
  } finally {
    dealing = false
    if (!game) draw()
  }
}
function start(table) {
  const session = new HostSession(table, room)
  play(session, async (board = false) => {
    const current = game
    const next = session.table.seats.map((s) => ({ ...s }))
    if (board && !room) {
      for (const s of next) {
        if (s.kind !== 'local') continue
        if (session.locals.length > 1 && !confirm('Pass to ' + s.name + ' to review their sideboard.')) return
        const revised = await sideboard(current.over, s.deck, table.mode, s.name)
        if (!revised || current !== game) return
        s.deck = revised
      }
    }
    // The same people and decks, a fresh shuffle.
    if (room) {
      state.decks[table.mode] = room.seats[0].deck
      room.again(board)
      leaveGame(true)
      return draw()
    }
    leaveGame(true)
    Promise.all(next.map((s) => checkDeck(s.deck, table.mode)))
      .then((reps) => {
        if (reps.some((r) => !r.ok)) {
          over.toast('Deck eligibility has changed. Check all decks again.')
          draw()
          return
        }
        if (!game && !guest && !room) start({ mode: table.mode, seats: next })
      })
      .catch(() => {
        draw()
        over.toast('Deck verification unavailable. Please try again.')
      })
  })
}
function play(session, onAgain) {
  over.closeAll()
  document.body.classList.add('playing')
  app.hidden = true
  const root = el('div')
  $('#table').replaceChildren(root)
  game = new GameScreen(root, session, {
    onLeave: (finished) => {
      session.leave(finished || !session.resumable)
      room = null
      if (guest) {
        guest = lobby = null
        clearAddress()
      }
      leaveGame()
      savedGame().then((g) => ((resume = g?.journal?.length ? g : null), draw()))
      draw()
    },
    onAgain,
    onBoard: onAgain && session.table.mode !== 'commander' ? () => onAgain(true) : null,
  })
  game.session = session
  keepAwake(true)
}
function leaveGame(finished) {
  if (!game) return
  if (finished) game.session.host?.close()
  game.destroy()
  game = null
  $('#table').replaceChildren()
  document.body.classList.remove('playing')
  app.hidden = false
  keepAwake(false)
}
async function carryOn() {
  const saved = resume
  if (!saved || dealing || game || guest || room) return
  dealing = true
  try {
    if (saved.version && saved.version !== version) {
      if (!available(saved.version)) throw Error('The engine this game needs is no longer available. Your save is still here.')
      return location.assign(engineUrl(saved.version, '#games'))
    }
    await prepare()
    const { table, journal } = saved
    table.saveId ||= 'current'
    for (const seat of table.seats) {
      const rep = await checkDeck(seat.deck, table.mode)
      if (!rep.ok) throw Error('Cannot resume with incompatible cards. ' + reasonFor(rep))
    }
    state.mode = table.mode
    state.decks[table.mode] = table.seats[0].deck
    if (table.code && table.seats.some((s) => s.kind === 'remote')) {
      state.mode = table.mode
      const seats = table.seats.map((s) => ({
        id: s.id || (s.kind === 'local' ? 'host' : crypto.randomUUID()),
        ticket: s.ticket,
        name: s.name,
        kind: { local: 'host', remote: 'friend', bot: 'bot' }[s.kind],
        deck: s.deck,
        level: s.level,
        here: false,
      }))
      room = new RoomHost({ mode: table.mode, code: table.code, seats }, roomHooks)
    }
    resume = null
    start({ ...table, journal })
  } catch (e) {
    over.toast(e.message || 'That game could not be opened.', 7000)
  } finally {
    dealing = false
  }
}
let lock = null
async function keepAwake(on) {
  try {
    if (on && !lock && navigator.wakeLock) {
      lock = await navigator.wakeLock.request('screen')
      lock.addEventListener('release', () => (lock = null))
    } else if (!on) {
      await lock?.release()
      lock = null
    }
  } catch {
    lock = null
  }
}
document.addEventListener('visibilitychange', () => {
  if (document.hidden) game?.session.host?.save()
  else if (game) keepAwake(true)
})
addEventListener('pagehide', () => game?.session.host?.save())
addEventListener('beforeunload', (e) => {
  if (game && !game.ended && game.session.online) e.preventDefault()
})

function help() {
  const rows = [
    ['Decks and collection', 'Look inside a deck to see prices, edit cards or restore versions. My collection on the start page tracks copies you own.'],
    ['Sideboarding', 'After a two-player game outside Commander, the host can choose Sideboard & rematch. Swap cards, confirm, then choose Ready online.'],
    ['Deck checks', 'Choose Replace card to see suggestions or search for another card. Every list must pass before the deal.'],
    ['Online', 'Guests choose Ready. Open Menu for voice, spectator links and playmats.'],
    ['Glowing gold', 'A card you can use right now. Tap it, or drag it onto the table.'],
    ['Glowing green', 'A card or player you can choose. Drag a spell onto its target to do both at once.'],
    ['Reading a card', 'Hover to preview, right-click or hold to inspect. Change the preview in Menu → Card inspector.'],
    ['Paying', 'Tidehall taps your lands for you. Tap them yourself first if it matters which.'],
    ['Moving on', 'Space presses the main action at the table. Enter uses the focused card. Focused buttons keep their own shortcuts.'],
    ['Answering', 'The game stops when you can answer a spell or an attack. Otherwise it keeps going.'],
    ['Oops', 'The curved arrow takes your last move back.'],
  ]
  const shut = over.dialog(
    'chooser',
    el(
      'div.choose-in',
      {},
      el(
        'div',
        {},
        el('h2', {}, 'How the table works'),
        el(
          'dl.help',
          {},
          rows.map(([a, b]) => [el('dt', {}, a), el('dd', {}, b)]),
        ),
        el(
          'p',
          {},
          'New to Magic? ',
          el('a', { href: 'https://magic.wizards.com/en/how-to-play', target: '_blank', rel: 'noopener' }, 'Wizards has a short guide.'),
        ),
        btn('Close', () => shut(), { kind: 'main' }),
      ),
    ),
    { dismiss: () => shut(), label: 'How the table works' },
  )
}

async function ensureDeck() {
  const { mode } = state
  if (!state.decks[mode]) {
    state.decks[mode] = await lib.lastDeck(mode)
    if (room && state.mode === mode) useMine(state.decks[mode])
  }
  draw()
  const p = state.locals[mode][0]
  if (!p.deck && strict(mode)) p.deck = await lib.starter('G')
  if (!p.deck) p.deck = await lib.byId(mode, mode === 'commander' ? 'AhoyMateys_LCC' : 'IzzetPhoenix_Q08')
  draw()
}

// Handy in the browser console when something looks wrong at the table.
globalThis.tidehall = {
  get game() {
    return game
  },
  get room() {
    return room || guest
  },
}

const hash = location.hash.slice(1)
// Links from the earlier version of Tidehall still belong to the open table.
if (/^(?:join=|duel=|practice=|forge(?:-join)?$|beacon$|commander$|standard$)/.test(hash)) location.replace('open.html#' + hash)
else {
  draw()
  await seal()
  const tableIn = (h) => h.match(/^#?table=([A-Za-z0-9]{6})$/)?.[1]
  const code = tableIn(hash)
  // A second invitation opened in the same tab.
  addEventListener('hashchange', () => {
    const next = tableIn(location.hash)
    if (!next || guest?.code === tidyCode(next)) return
    if (game || room || guest) return over.toast('Leave this table first, then open the link again.')
    state.with = 'friends'
    visit(tidyCode(next))
  })
  if (code || hash === 'friends') state.with = 'friends'
  const saved = await savedGame()
  if (saved?.journal?.length && saved.v === 1) resume = saved
  homeReady = true
  await ensureDeck()
  if (/^watch=[a-z0-9-]+$/i.test(hash)) watch(over, hash.slice(6))
  else if (code) visit(tidyCode(code))
  else if (hash === 'quick') {
    // Refreshing after a game should never deal a second one.
    clearAddress()
    quickPlay()
  } else if (hash === 'setup' || hash === 'friends') focusSetup()
  else if (hash === 'builder') showBuilder()
  else if (hash === 'decks') showDecks()
  else if (hash === 'rules') help()
  else if (hash === 'games') showGames()
  else if (hash === 'collection') showCollection()
  // Fetch the engine quietly while decks are being chosen.
  if (!blocker() && !navigator.connection?.saveData)
    prepare((s) => ((share = s), dealing && dealButton.now?.relabel()))
      .then(() => {
        // The last pieces a game needs, so the next visit works without a connection.
        const at = (f) => new URL('../' + f, import.meta.url)
        for (const f of [files.worker, files.launcher, at('art/chart.svg'), at('type/alegreya-sans-latin-400-normal.woff2')]) fetch(f).catch(() => {})
      })
      .catch(() => {})
  for (const event of ['pointerdown','keydown','touchend']) document.addEventListener(event, sfx.unlock, { once: true, passive: true })
}
