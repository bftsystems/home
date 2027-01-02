import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import '../tools/node-platform.mjs'
import { catalogue, inspect, checkDeck, options, replaceCard } from './compat.js'
import { EventEmitter } from 'node:events'
import { mock } from 'node:test'
import { Guest, RoomHost, tidyCode, validCode } from './net.js'
import { peerOptions, validRelay } from './connection.js'
import { publicFrame } from './viewer.js'
import { key } from './cards.js'
const memory = new Map()
globalThis.localStorage = { getItem: (k) => memory.get(k), setItem: (k, v) => memory.set(k, v) }
globalThis.fetch = async (url) => {
  if (String(url).includes('api.scryfall')) throw Error('Offline test')
  return new Response(readFileSync(new URL('../lists.bin', import.meta.url)))
}
const lib = await import('./decklib.js')
const { listText } = await import('./library.js')
const { sample } = await import('./studio.js')
const db = await catalogue()
for (const n of ['Flickering Ward', 'Shielded by Faith', 'Arcane Lighthouse', 'Darksteel Mutation'])
  assert.equal(db.get(key(n)).aiExclusion, 'All')
for (const mode of ['commander', 'sixty', 'standard', 'pioneer', 'modern']) {
  const used = []
  for (const style of ['balanced', 'control', 'aggressive', 'ramp']) {
    const bot = await lib.surprise(mode, used, style)
    assert(inspect(bot, mode, db).ok, bot.title)
    if (mode === 'commander' || mode === 'sixty') assert(!used.includes(bot.title))
    used.push(bot.title)
    for (const n of lib.names(bot)) {
      const flag = db.get(key(n))?.aiExclusion
      assert(!flag || (mode === 'commander' && flag === 'NonCommander'), bot.title + ' includes ' + n)
    }
  }
}
console.log('PASS surprise opponents avoid Forge exclusions in all five formats')
const problem = 'Unimplemented Test Card'
const deck = lib.tidy(lib.parseList('Deck\n59 Island\n1 ' + problem + '\n\nSideboard\n3 Plains (M21) 260', 'A deck'))
const { report, deck: same, blocked } = await lib.playable(deck, 'sixty')
assert(blocked)
assert.equal(same.main[59], problem)
assert.equal(report.issues.length, 1)
const issue = report.issues[0]
const rows = options(db, deck, 'sixty', issue).slice(0, 5)
assert.equal(new Set(rows.map((c) => c.name)).size, 5)
assert(
  rows.every((r) => /^U*$/.test(r.id)),
  JSON.stringify(rows.map((r) => [r.name, r.id])),
)
for (const r of rows) assert((await checkDeck(replaceCard(deck, issue, r.name), 'sixty')).ok)
const fixed = replaceCard(deck, issue, 'Island')
assert.equal(fixed.main.length, 60)
assert.equal(deck.main[59], problem)
assert.equal(sample(fixed.main).length, 7)
const allProblems = [
  'A totally unknown test card',
  ...Object.keys(JSON.parse(readFileSync(new URL('../engine/left-out.json', import.meta.url)))),
  ...JSON.parse(readFileSync(new URL('../engine/adapted.json', import.meta.url))),
]
for (const bad of allProblems) {
  for (const z of ['main', 'leaders', 'side']) {
    const d = { ...fixed, [z]: [...fixed[z], bad] }
    assert(!inspect(d, z === 'leaders' ? 'commander' : 'sixty', db).ok, bad + ' in ' + z)
  }
}
const cmd = { ...fixed, leaders: ['Hakbal of the Surging Soul'], main: [...Array(98).fill('Island'), problem] }
const candidates = options(db, cmd, 'commander', inspect(cmd, 'commander', db).issues[0]).slice(0, 5)
assert.equal(candidates.length, 5)
assert(candidates.every((x) => /^[GU]*$/.test(x.id)))
console.log('PASS strict compatibility', allProblems.length, 'exceptions across three zones, five replacements, original deck preserved')
const sent = []
const guest = Object.assign(Object.create(Guest.prototype), { linked: true, wire: { send: (m) => sent.push(m) } })
assert(!(await guest.confirmDeck(deck, 'sixty')).ok)
assert.equal(sent.length, 0)
const canceled = guest.confirmDeck(fixed, 'sixty')
guest.unready()
assert.equal(await canceled, null)
const stale = guest.confirmDeck(fixed, 'sixty')
guest.wire = { send: (m) => sent.push(m) }
assert.equal(await stale, null)
assert.deepEqual(
  sent.map((m) => m.t),
  ['unready'],
)
assert((await guest.confirmDeck(fixed, 'sixty')).ok)
assert.equal(guest.deck, fixed)
assert.deepEqual(sent.at(-1).deck.side, fixed.side)
guest.unready()
assert.equal(guest.deck, null)
assert((await guest.confirmDeck(fixed, 'sixty')).ok)
assert.deepEqual(
  sent.map((m) => m.t),
  ['unready', 'deck', 'unready', 'deck'],
)
console.log('PASS guest Ready, cancellation, reconnect and card verification')
const saved = lib.saveDeck(fixed)
const next = lib.tidy(lib.parseList(listText(saved), 'Edited'))
assert.deepEqual(next.side, saved.side)
assert.deepEqual(next.prints, saved.prints)
lib.saveDeck({ ...next, id: saved.id })
assert.equal(JSON.parse(memory.get('th3:versions:' + saved.id))[0].d.title, 'A deck')
lib.keepDeck('sixty', saved)
assert.deepEqual(await lib.lastDeck('sixty'), lib.tidy(saved))
assert.deepEqual(lib.myDecks()[0].side, fixed.side)
console.log('PASS sideboard, printings, versions and selected deck')
assert(db.get('island').basic)
assert(inspect(fixed, 'standard', db).ok)
assert(!inspect({ ...fixed, side: Array(16).fill('Plains') }, 'standard', db).ok)
assert(!inspect({ ...fixed, main: Array(59).fill('Island') }, 'standard', db).ok)
assert(!inspect({ ...fixed, side: ['Sol Ring'] }, 'standard', db).ok)
assert(!(await checkDeck(fixed, 'standard')).ok, 'fails closed when current legality unavailable')
for (const row of await lib.readyMade('standard')) {
  const d = await lib.openReady(row)
  const result = inspect(d, 'standard', db)
  assert(result.ok, JSON.stringify(result))
  assert(!inspect({ ...d, side: [d.main.at(-1)] }, 'standard', db).ok)
}
const hidden = { identity: { name: 'Hidden information' } }
const board = publicFrame({
  turn: 1,
  step: 'main1',
  players: [{ id: 'p', name: 'You' }],
  zones: ['hand', 'library', 'battlefield', 'command', 'graveyard', 'exile'].map((zone) => ({
    ownerId: 'p',
    zone,
    cards: [{ ...hidden, faceDown: !['hand', 'library'].includes(zone) }],
  })),
  stack: [],
  secret: 'Hidden information',
})
assert(!JSON.stringify(board).includes('Hidden information'))
console.log('PASS format checks, starters and privacy of spectator feed')
const imported = lib.tidy(
  lib.parseList(
    JSON.stringify({
      name: 'Moxfield export',
      boards: {
        mainboard: { cards: { x: { quantity: 60, card: { name: 'Island', set: 'm21', cn: '265' } } } },
        sideboard: { cards: { y: { quantity: 2, card: { name: 'Plains' } } } },
      },
    }),
  ),
)
assert.equal(imported.side.length, 2)
assert.equal(imported.main.length, 60)
assert.deepEqual(imported.prints.Island, ['m21', '265'])
console.log('PASS Moxfield JSON import')

const { pricesFor, editCopy } = await import('./copies.js')
const { samePool } = await import('./sideboard.js')
const { importCounts, missingFrom } = await import('./collection.js')
const mixed = lib.tidy(
  lib.parseList('Deck\n2 Island (M21) 265 *F*\n1 Island (BRO) 271\n1 Island\n56 Forest\n\nSideboard\n2 Plains [M21:260]\n1 Island (M21) 266 *E*'),
)
const trip = lib.tidy(lib.parseList(listText(mixed)))
assert.deepEqual(pricesFor(mixed), pricesFor(trip))
assert.equal(pricesFor(trip)[0].finish, 'F')
assert.equal(pricesFor(trip).at(-1).finish, 'E')
assert.equal(pricesFor(trip)[3].set, undefined)
const match = editCopy(editCopy(trip, 'main', 1, 'Island', 'side'), 'side', 0, 'Plains', 'main')
assert(samePool(trip, match))
assert(!samePool(trip, editCopy(match, 'side', 0, 'Mountain')))
assert.equal(match.main.length, 60)
assert.equal(pricesFor(match).at(-1).finish, 'F')
const moxtwo = lib.tidy(
  lib.parseList(
    JSON.stringify({
      boards: {
        mainboard: {
          cards: [
            { quantity: 2, card: { name: 'Island', set: 'm21', cn: 265 }, finish: 'foil' },
            { quantity: 1, card: { name: 'Island', set: 'bro', cn: '271' } },
          ],
        },
      },
    }),
  ),
)
assert.equal(listText(moxtwo), 'Deck\n2 Island (M21) 265 *F*\n1 Island (BRO) 271')
const owned = importCounts('{"Island":3,"Forest":56,"Plains":2}', db)
assert.deepEqual(missingFrom(trip, owned), [{ name: 'Island', have: 3, need: 5 }])
assert.throws(() => importCounts('{"Island":-1}', db))
const wantsBoard = lib.tidy(lib.parseList('Deck\n59 Island\n1 Burning Wish\n\nSideboard\n1 Divination'))
const problemBoard = inspect(wantsBoard, 'sixty', db)
assert(problemBoard.ok)
assert(!inspect({ ...wantsBoard, side: ['Lurrus of the Dream-Den'] }, 'sixty', db).ok)
assert(inspect({ ...wantsBoard, side: [] }, 'sixty', db).ok)
assert(inspect({ ...wantsBoard, main: [...Array(59).fill('Island'), 'Cram Session'], side: ['Environmental Sciences'] }, 'sixty', db).ok)
assert(inspect({ ...wantsBoard, main: [...Array(59).fill('Island'), 'Cram Session'], side: ['Divination'] }, 'sixty', db).ok)
console.log('PASS mixed editions, finishes, backups, missing quantities and sideboard swaps')

const commander = (leaders, other = [], land = 'Island') =>
  inspect({ leaders, main: [...other, ...Array(100 - leaders.length - other.length).fill(land)], side: [] }, 'commander', db)
const lead = ['Hakbal of the Surging Soul']
assert(commander(lead).ok)
assert(!commander(lead, ['Mountain']).ok)
assert(!commander(lead, ['Sol Ring', 'Sol Ring']).ok)
assert(!commander(lead, ['Black Lotus']).ok)
assert(!commander(['Sol Ring']).ok)
assert(!commander([...lead, 'Talrand, Sky Summoner']).ok)
assert(commander(['Tymna the Weaver', 'Thrasios, Triton Hero']).ok)
assert(commander(['Wilson, Refined Grizzly', 'Shameless Charlatan']).ok)
assert(commander(['The Fourth Doctor', 'Clara Oswald']).ok)
assert(commander(['Sylvia Brightspear', 'Khorvath Brightflame'], [], 'Plains').ok)
assert(!inspect({ ...fixed, side: [], leaders: lead }, 'commander', db).ok)
assert((await checkDeck(await lib.lastDeck('commander'), 'commander')).ok)
for (const mode of ['pioneer', 'modern', 'standard']) {
  assert(!inspect({ ...fixed, side: Array(16).fill('Island') }, mode, db).ok)
  assert(!inspect({ ...fixed, main: [...fixed.main, ...Array(5).fill('Llanowar Elves')] }, mode, db).ok)
  assert(!(await checkDeck(fixed, mode)).ok)
}
console.log('PASS Commander pairs, singleton, size, bans, colors and all competitive formats')
const { pilot } = await import('./pilot.js')
const ai = pilot({ level: 'tactical' }),
  easy = pilot({ level: 'practice' })
const state = {
  players: [
    { id: 'me', life: 20 },
    { id: 'other', life: 6 },
  ],
  stack: [],
  turn: 1,
  step: 'main1',
  zones: [{ ownerId: 'me', zone: 'hand', cards: Array(7).fill({ types: ['Land'] }) }],
}
assert.equal(ai({ type: 'mulligan', mulliganCount: 0 }, state, 'me').keep, false)
assert.equal(easy({ type: 'mulligan', mulliganCount: 0 }, state, 'me').keep, true)
for (const [intent, id] of [
  ['draw', 'me'],
  ['damage', 'other'],
]) {
  const result = ai(
    { type: 'chooseBoardTargets', intent, candidates: state.players.map((p) => ({ id: p.id, kind: 'player' })), chosenTargets: 0, minTargets: 1 },
    state,
    'me',
  )
  assert.equal(result.chosen[0].id, id)
}
console.log('PASS practice and tactical decisions')

const { countsCSV, cardRows } = await import('./csv.js')
const { deckChanges, landOdds } = await import('./analysis.js')
const { repairGroup } = await import('./compat.js')
const { changes, stepLabel } = await import('./events.js')
const { seatOrder } = await import('./session.js')
const { keywordCounts, standingIssues } = await import('../tools/coverage.mjs')
const wrapped = lib.tidy(
  lib.parseList(
    JSON.stringify({
      data: {
        boards: {
          mainboard: { cards: [{ card: { name: 'Island' }, quantity: 3, setCode: 'm21', collectorNumber: '265', isFoil: 'false' }] },
          commanders: { card: { name: 'Hakbal of the Surging Soul' }, quantity: 1 },
          sideboard: { cards: [{ card: { name: 'Plains' }, quantity: 1, set: 'm21', cn: '260', foil: 'etched' }] },
        },
      },
    }),
  ),
)
assert.deepEqual(wrapped.leaders, ['Hakbal of the Surging Soul'])
assert.deepEqual(wrapped.copies.main[0], ['m21', '265'])
assert.deepEqual(wrapped.copies.side[0], ['m21', '260', 'E'])
const file =
  '\uFEFFQuantity,Name,Board,Set Code,Collector Number,Finish\r\n' +
  '1,"Hakbal of the Surging Soul",Commander,LCC,3,Foil\r\n' +
  '2,Island,Mainboard,M21,265,foil\r\n1,Island,Mainboard,BRO,271,regular\r\n' +
  '1,"Talrand, Sky Summoner",Sideboard,M13,72,etched\r\n1,Plains,Maybeboard,,,'
const parsed = lib.tidy(lib.parseList(file))
assert.deepEqual(parsed.leaders, ['Hakbal of the Surging Soul'])
assert.deepEqual(parsed.side, ['Talrand, Sky Summoner'])
assert.deepEqual(parsed.main, ['Island', 'Island', 'Island'])
assert.deepEqual(
  pricesFor(parsed).map(({ set, number, finish }) => [set, number, finish]),
  [
    ['lcc', '3', 'F'],
    ['m21', '265', 'F'],
    ['m21', '265', 'F'],
    ['bro', '271', undefined],
    ['m13', '72', 'E'],
  ],
)
assert.deepEqual(pricesFor(lib.tidy(lib.parseList(listText(parsed)))), pricesFor(parsed))
assert.throws(() => lib.parseList(file.replace('Commander,LCC', 'Unknown,LCC')))
assert.throws(() => lib.parseList('Quantity,Name\n1,Island\n500,Forest'))
assert.throws(() => [...cardRows('Quantity,Name\n2,"incomplete')])
assert.throws(() => [...cardRows('Quantity,Name\n2,Talrand, Sky Summoner')])
const csv = countsCSV([
  [2, 'Island'],
  [1, 'Talrand, Sky Summoner'],
  [3, 'Island'],
])
assert.deepEqual({ ...importCounts(csv, db, { island: 4 }) }, { island: 9, 'talrand, sky summoner': 1 })
assert.equal([...cardRows(countsCSV([[1, 'A "quoted", name']]))][0].name, 'A "quoted", name')
const inventory = { island: 2 }
for (const qty of ['-1', '0', '9999', 'NaN', '1.1']) assert.throws(() => importCounts('Name,Count\nIsland,' + qty, db, inventory))
assert.throws(() => importCounts('Name,Count\nIsland,4\nInvalid testing card,2', db, inventory))
assert.deepEqual(inventory, { island: 2 })
assert.equal(deckChanges(parsed, structuredClone(parsed)).length, 0)
const printing = structuredClone(parsed)
printing.copies.main[1] = ['bro', '271']
assert.deepEqual(
  deckChanges(parsed, printing).map(({ print, count }) => [print, count]),
  [
    ['M21 265 F', -1],
    ['BRO 271', 1],
  ],
)
assert.deepEqual(landOdds(6, 6), [])
assert.equal(landOdds(99, 99)[7], 1)
assert.equal(landOdds(60, 0)[0], 1)
assert.equal(landOdds(8, 1)[1], 7 / 8)
assert(Math.abs(landOdds(60, 24).reduce((a, b) => a + b, 0) - 1) < 1e-9)
console.log('PASS CSV deck and collection transfers, printing diffs and opening-hand probabilities')

const badGroup = lib.tidy(lib.parseList('Deck\n57 Island (M21) 265\n3 ' + problem + '\nSideboard\n1 ' + problem + '\n2 Forest'))
const badReport = inspect(badGroup, 'sixty', db)
const result = repairGroup(badGroup, 'sixty', db, badReport.issues[0], badReport, 'Island')
assert.equal(result.count, 3)
assert.equal(badGroup.main.at(-1), problem)
assert.equal(result.deck.main.at(-1), 'Island')
assert.equal(pricesFor(result.deck)[0].number, '265')
assert.equal(inspect(result.deck, 'sixty', db).issues.length, 1)
assert.deepEqual(result.deck.side, badGroup.side)
const strictGroup = { ...badGroup, side: ['Llanowar Elves', 'Llanowar Elves'] }
for (const mode of ['standard', 'pioneer', 'modern']) {
  const rep = inspect(strictGroup, mode, db)
  assert.equal(repairGroup(strictGroup, mode, db, rep.issues[0], rep, 'Llanowar Elves'), null)
  assert(repairGroup(strictGroup, mode, db, rep.issues[0], rep, 'Island'))
}
const badCommander = { ...cmd, main: [...Array(97).fill('Island'), problem, problem], side: [] }
const cr = inspect(badCommander, 'commander', db)
assert.equal(repairGroup(badCommander, 'commander', db, cr.issues[0], cr, 'Sol Ring'), null)
assert(repairGroup(badCommander, 'commander', db, cr.issues[0], cr, 'Forest'))
const special = [...db.values()].find((r) => r.type === 'Scheme' && !r.reason)
assert(special)
assert(!inspect({ ...fixed, side: [special.name] }, 'sixty', db).ok)
assert(!options(db, deck, 'sixty', issue).some((r) => r.k === special.k))
assert(!options(db, fixed, 'sixty', null, { owned: true }, { island: 60, plains: 3 }).length)
assert.equal(options(db, fixed, 'sixty', null, { owned: true }, { island: 61, plains: 3 })[0].k, 'island')
const seats = [{ kind: 'bot', level: 'forge' }, { kind: 'local' }, { kind: 'bot', level: 'tactical' }, { kind: 'remote' }]
assert.deepEqual(seatOrder(seats), [seats[1], seats[3], seats[2], seats[0]])
console.log('PASS same-zone repairs, format limits, special cards, available copies and mixed seats')

const visible = { id: 'x', identity: { name: 'Public' }, power: 3, toughness: 4, types: ['Creature'] }
const masked = { ...visible, id: 'y', identity: { name: 'Sensitive', faceDown: true }, power: 99 }
const frame = publicFrame({
  players: [{ id: 'one', name: 'Player', life: 12 }],
  zones: [{ ownerId: 'one', zone: 'battlefield', cards: [visible, masked] }],
  stack: [masked, { sourceCard: masked }, { hidden: true, sourceCard: visible }, { sourceCard: visible }, { isCasting: true, sourceCard: visible }],
  combatAssignments: [{ blockerId: 'x' }],
})
assert(!JSON.stringify(frame).match(/Sensitive|99/))
assert.deepEqual(frame.stack, ['Face down', 'Face down', 'Face down', 'Public'])
assert(frame.players[0].board[0].blocking)
assert.equal(frame.players[0].board[0].stats, '3/4')
const prior = { players: [{ name: 'Player', life: 16, board: [] }], stack: [] }
const moments = changes(prior, frame)
assert(moments.includes('Player -4 life'))
assert(moments.some((x) => x.includes('blocking')))
assert.deepEqual(changes(frame, frame), [])
assert.equal(stepLabel('combatFirstStrikeDamage'), 'First strike damage')
assert.equal(standingIssues(db).length, [...db.values()].filter((r) => r.reason && (!r.canonical || r.canonical === r.k)).length)
assert.deepEqual(keywordCounts([{ keywords: ['A', 'A'] }, { keywords: ['A', 'B'] }]), [
  { keyword: 'A', cards: 2 },
  { keyword: 'B', cards: 1 },
])
console.log('PASS public events, hidden identities, blockers, damage and release reporting')


assert.equal(tidyCode(' https://example.org/tidehall/?engine=old#table=abc234 '), 'ABC234')
assert(!validCode(tidyCode('https://example.org/#table=ABC234&turn=other')))
const defaults = {
  iceServers: [
    { urls: 'stun:example.org:3478' },
    { urls: ['turn:example.org:3478', 'turns:example.org:443?transport=tcp'], username: 'default', credential: 'default' },
  ],
}
const relay = { urls: 'turns:private.example.org:443?transport=tcp', username: 'user', credential: 'temporary' }
assert(validRelay(relay))
for (const urls of ['https://example.org', 'turn:user@host', 'turn:host:65536', 'turn:host?apiKey=oops', 'turns:host?transport=udp'])
  assert(!validRelay({ ...relay, urls }))
assert(!validRelay({ ...relay, credential: '' }))
const routes = peerOptions(defaults, relay).config.iceServers
assert.deepEqual(routes[0], relay)
assert.deepEqual(routes[1], defaults.iceServers[0])
assert.deepEqual(routes[2].urls, ['turn:example.org:3478', 'turns:example.org:443?transport=tcp', 'turn:example.org:3478?transport=tcp'])
assert.equal(routes[2].credential, 'default')
assert.equal(defaults.iceServers[1].urls.length, 2)
assert(!JSON.stringify(peerOptions(defaults, null)).includes('temporary'))

// Lose the broker twice while a data channel stays up. A late event after
// closing the room must not bring back the invite or schedule more retries.
class TestPeer extends EventEmitter {
  reconnect() {
    this.disconnected = false
    this.retries = (this.retries || 0) + 1
  }
  disconnect() {
    this.disconnected = true
    this.emit('disconnected')
  }
  destroy() {
    this.destroyed = true
  }
}
globalThis.window = { Peer: TestPeer }
mock.timers.enable({ apis: ['setTimeout'] })
try {
  const room = new RoomHost({ name: 'Host', code: 'ABC234' }, {})
  await Promise.resolve()
  assert.equal(room.state, 'opening')
  const peer = room.peer
  peer.emit('open')
  const line = {}
  room.wires.set('guest', line)
  for (let count = 1; count <= 2; count++) {
    peer.emit('error', { type: 'network' })
    peer.disconnect()
    assert.equal(room.state, 'reconnecting')
    mock.timers.tick(1500 * count)
    assert.equal(peer.retries, count)
  }
  peer.emit('open')
  assert.equal(room.code, 'ABC234')
  assert.equal(room.state, 'open')
  assert.equal(room.wires.get('guest'), line)
  peer.disconnect()
  room.suspend()
  peer.emit('open')
  mock.timers.tick(30000)
  assert.notEqual(room.state, 'open')
  assert.equal(peer.retries, 2)
} finally {
  mock.timers.reset()
  delete globalThis.window
}
console.log('PASS invite links, TURN server selection and host recovery after repeated broker disconnects')

await import('./relay-checks.mjs')
