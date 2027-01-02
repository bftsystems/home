# Tidehall

[Tidehall home](https://bftsystems.github.io/StudioShelf/tidehall/) · [Sit down and play](https://bftsystems.github.io/StudioShelf/apps/tidehall/) · [Decks](https://bftsystems.github.io/StudioShelf/apps/tidehall/#decks) · [The open table](OPEN-TABLE.md)

Play with friends or computer opponents in your browser. Tidehall checks decks against its installed Forge rules engine. No account or local server required.

## Start screen

- **Quick Play** starts a computer match with the selected format, deck and opponent settings. First-time players start with a ready-made Commander deck. The normal card checks still run.
- **Play with Friends** jumps to the controls for hosting a table or joining with a code.
- **Deck Builder** opens a new deck in the selected format. The **Decks** menu still lets you browse, edit or import decks.
- **My Collection** opens the cards you own on this device.
- **Saved Games & Replays** opens match history. If you have a game in progress, **Carry on** resumes it directly.

Use **Game setup** below the shortcuts to change format, choose decks or opponents, or play on one device.

## Start a game

1. Choose who you play with: **The computer**, **Friends online** or **This device** (one screen, passed around).
2. Choose **Commander** for two to four players or **Casual · 60 cards**, **Standard**, **Pioneer** or **Modern** for two.
3. Pick a deck with **Change deck**. There are over 180 ready-made Commander decks and over 600 with 60 cards, newest first.
4. Online guests press **Ready** after checking their decks. The host checks every seat again before **Deal the cards**. Selecting a different deck clears readiness.

**With friends.** Both players should refresh Tidehall first. Choose **Friends online → Open a table**, then send the link or tell them the code once it appears. Guests can open the link, paste it in **Join a friend**, or enter the six-character code. Your browser runs the game for everyone, so keep the page open. If anyone loses the connection or reloads, they get their seat back. If your own page closes, open Tidehall again and choose **Carry on**; your friends reconnect by themselves.

**Automatic relay.** Tidehall tries WebRTC first. If no game channel opens within four seconds, it also tries the [Tidehall HTTPS relay](https://tidehall-relay.bfarmtruck.chatgpt.site). Both players should load an up-to-date copy. The meeting service still needs to be reachable. A relay connection is labeled in the lobby. No account or manual setup is needed. It may take longer to see a move. Voice and spectator connections still use WebRTC.

**If a friend cannot join.** Keep the host tab open. If the code disappears, wait for Tidehall to reconnect and show it again. If the meeting service cannot find a table, check the code with the host. If the browsers cannot connect, try another network and press **Join** with the retained code. On restrictive networks, players with their own TURN provider can open **Connection settings** before hosting or joining. Enter a TURN address (for example `turns:relay.example.org:443?transport=tcp`), temporary username and temporary credential. Never enter an API key. Settings are stored in this tab’s session storage and excluded from invitations. Use **Remove relay** to clear them.

**With computers.** Surprise opponents prefer decks that pass the rules check and avoid cards Forge flags as hard for its AI to play. You can still choose an opponent’s deck yourself. Set the table difficulty or select Practice, Tactical or Forge AI beside each computer in a multi-opponent game. Hosts can also set the difficulty of a computer at an online table. **Use table difficulty** follows the shared setting. Native Forge seats follow the other seats in turn order. Your choices stay with the saved game.

## Fix a blocked deck

1. Open **Change deck** or **Look inside**. A missing script, unrecognized name or known approximation blocks the deal, including in the sideboard and command zone. A failed check also blocks play.
2. Choose **Replace card**. Tidehall ranks up to five supported options by type, cost, colors, subtypes and keywords. A narrow card pool can yield fewer. Inspect a card before deciding. Suggestions do not guarantee the same effects or power level.
3. Choose a suggestion, enter your own search, or select **Choose another deck**. Use **Replace** for one copy. **Replace all** appears when two or more flagged copies in the same section share a problem and the entire swap passes the local check without new issues. **Undo** and **Redo** apply to the whole edit. Other sections stay unchanged.
4. Choose **Use changes** to try the revision without overwriting your saved list, or save it to **My decks**. Tidehall checks the revised deck again. It never fills missing slots with basic lands.

**Rules & engine** lets you look up excluded cards and missing mechanics. A passing check means the engine has a script and no known compatibility block. Interactions between cards can still have bugs.

## At the table

| | |
| --- | --- |
| **Glows gold** | You can use this card now. Click it or drag it onto the table. On a phone, tap it for a close look with its actions, or drag it up out of your hand. |
| **Glows green** | You can choose this card or player. Drop a spell on its target to do both at once. |
| **Read a card** | Hover on a wide screen for a side preview. Right-click or hold your finger on a card for a close look. The close look has the current wording, the rulings and **Change art**. |
| **The big button** | Always says what happens next. Space presses it at the table, even with a card focused. Enter uses the focused card. Buttons and text fields keep their normal keyboard behavior. |
| **Paying** | Lands are tapped for you. Tap them yourself first if it matters which. |
| **The curved arrow** | Takes back your last move. Online, the others are asked first. In a long game with several computers this can take a while on a phone, and Tidehall tells you how long. |

The game stops for you when you can answer a spell or an attack, and moves on when you cannot. **Menu → Where to stop** adds more stops, and **Stop at every chance to act** gives you full control. The same menu sets the pace of the other players and the card sounds.

If you are knocked out and only computers are left, the game ends for you there. With friends still in it, you can stay and watch.

- **Stack** updates while open and shows pending effects in resolution order with their targets. Open a life total for commander damage by source, or use **Menu → Commander damage** for the whole table. Search **What happened** by card name or ability text. The log keeps the name shown at the time of the play.
- **Menu → Card inspector** switches mouse previews between a side panel, a large floating card and off. The setting stays on this device.
- **Menu → Playmat & portraits** lets you use your own images on this browser and dim the background behind the cards.
- **Menu → Effects & sound** lets you choose **Full**, **Subtle** or **Off**. Use the action selector and **Preview** to try a sound and animation without making a move. Full shows trails, ripples and sparks. Subtle uses short pulses. Your device’s reduced-motion preference takes priority.
- **Card sounds** mutes or enables all game audio. **Game sounds** adjusts actions such as draws, mana taps, casts, attacks and blocks. **Turn alerts** adjusts the cue at the start of your turn and reminders to act when an online game is in a background tab. Voice chat is separate. Settings are saved on this browser. If you hear nothing, tap the page and check the browser’s audio permission.
- **Menu → Voice chat** is opt-in. Join to enable the microphone, mute yourself, set each player’s volume where supported, and choose **Leave voice** to disconnect. Closing the panel leaves voice active.
- Hosts can select **Menu → Invite spectators**. Share the separate link only with trusted viewers. It shows the public board without player controls, hands, library contents, voice or chat. **Spectator controls** shows how many of the eight viewer seats are occupied. **Stop sharing** revokes the link. Reloading the host also stops the broadcast.
- **Saved Games & Replays** lists games on the host device. Every new match has its own save. Delete requires confirmation. Select **Replay** to rebuild the public board from the game seed and recorded actions, then jump to a turn, scrub, step through it or play at 0.5× to 4× speed. **Key moments** jumps to visible changes in life, combat, battlefield or stack. A cleared stack can mean resolution, removal or countering. The replay only describes changes between recorded public boards. Find a saved match by deck, player, format or status. Replays require a compatible engine and exclude chat and audio. Browser storage can be cleared.

## Your own decks

**Decks → Bring in a deck** accepts a Moxfield URL, JSON export, CSV or text list. Put one quantity and card name per line under `Commander`, `Deck` or `Sideboard`. Set and collector numbers such as `(LCC) 5` preserve printing choices. Multiple editions of the same card stay separate on export. The builder recognizes `*F*` for foil and `*E*` for etched copies. The battlefield displays one preferred printing per name and player. If a site blocks a direct request, paste or open its export instead. Use **Export list** for a text backup.

For CSV, include `Quantity` and `Name`. Add `Board` to separate the commander, main deck and sideboard. Omit that column for an all-main list. Use a set code alongside the collector number, and quote names containing commas. For example,

```csv
Quantity,Name,Board,Set Code,Collector Number,Finish
1,"Talrand, Sky Summoner",Commander,M13,72,foil
12,Island,Mainboard,M21,265,regular
```

Use **Build a deck** to start a list or **Deck builder** to edit one. Filter by type, color, mana value, rarity or ownership. **Copies available** deducts copies already in all three sections. The **Gallery** tab groups identical printings by section and mana value. Filter by name, type or set code, inspect a card or move that specific printing to or from the sideboard. Sort by name, cost or copies owned. **Search Scryfall** runs a live query and shows matching supported results. **Opening hand** deals practice draws and shows exact seven-card land probabilities before mulligans, using the indexed land type. It excludes the sideboard and commanders. **Versions** previews additions, removals and printing changes before restoring any of 12 saved edits as a draft. Save the draft to keep it.

**My Collection** on the start page tracks quantities by name on this device. Export or import a JSON backup or CSV with Quantity and Name. Duplicate rows combine by name. Check **Add to existing counts** to merge, or leave it off to replace the collection after confirmation. Invalid quantities and unknown names cancel the entire import. Indexed cards marked **Collection only** can be tracked even when the engine lacks their rules. **Analysis & prices** shows the mana curve, colors, missing copies, a printing breakdown and an estimated USD value. Unpriced copies are excluded. For mixed printings, owned quantities apply in list order. **Download missing copies** exports the shortfall as CSV. Use **Check another format** to test the draft while keeping the current table settings. The host still verifies every seat before play.

### Format checks

- **Commander** checks 100 cards including commanders, known bans, singleton exceptions, color identity and compatible commander pairs. Checks use bundled metadata with available Scryfall updates. If a precon includes optional planes or schemes, choose **Set aside planes and schemes** to review it as a regular deck. Commander sideboards and companions are unavailable.
- **Standard**, **Pioneer** and **Modern** require current Scryfall legality cached for at most 24 hours, at least 60 main cards, at most 15 in the sideboard, and copy limits across both sections. If current legality cannot be verified, the deal stays blocked.
- **Casual · 60 cards** allows house rules with a minimum of 20 cards. Card compatibility checks apply in every format.

### Sideboarding between games

After a non-Commander game the host can select **Sideboard & rematch**. Online, each player selects **Sideboard** at their seat. Use **Board in** and **Board out**, then **Confirm deck**. Guests must press **Ready** again. The host verifies the combined card pool and rechecks each deck. **Allow new decks** ends the pool restriction. On one device, pass it to each player when prompted. Computer opponents keep their decks. Swaps leave saved lists unchanged.

Outside Commander, the browser engine receives each player’s sideboard during play. The release test casts Burning Wish and checks that the selected card moves into the correct hand. Companion declaration is still unavailable. Move a companion out of the sideboard or replace it before starting.

**Computer opponents.** Practice uses simple plays. Tactical considers opening lands, blocker survival, target ownership and spell priorities. These lightweight opponents use the engine’s legal prompts. Forge AI uses the engine’s own computer player. Strategy affects surprise deck selection and the lightweight opponents’ play style. It cannot change Forge’s internal decision logic.

## What it knows

- **Pictures and wording** come from [Scryfall](https://scryfall.com) while you play, so new printings and changed wording show up by themselves. They are kept on your device after the first time.
- **Rules** run in [Forge](https://github.com/Card-Forge/forge) through a [Manabrew](https://github.com/witchesofthehill/manabrew) browser build. The winner of the opening roll chooses the starting player. No desktop service is needed.
- **Rules & engine** shows the installed build and lets you search by card or keyword. Turn off **Blocked only** to include supported names. **Empower** shows coverage for the 35 paper cards in the December 31, 2026 check. The engine handles the keyword directly. Other print types appear separately in the results.
- The pack includes alternate names. [Excluded scripts](engine/left-out.json) list missing rules. The catalogue also contains names with no Forge script. Unknown names, missing rules and any [approximations](engine/adapted.json) still prevent a deal. Script coverage cannot guarantee every interaction.
- **Check for updates** compares the published version and the source revisions on GitHub. It sends no deck data. The [automatic updater](../../.github/workflows/tidehall-update.yml) checks for new browser-compatible Forge revisions every day. It builds and publishes them after the coverage and gameplay checks pass. Desktop changes alone do not trigger a new browser build. A new card can appear on Scryfall before Forge supports it.
- New visits pick up the published engine. An open match keeps its version. Reload both devices before a new game. Your decks and collection stay in the browser. For a save or replay from one of the three previous releases, choose **Open matching engine** in **Saved games & replays**, then **Resume** or **Replay**. Select **Use latest engine** to return. Games outside that window stay listed but require their original engine.

## What you need

- Chrome or Edge 119, Firefox 120, Safari 18.2 or newer. Older browsers can still join a friend's table.
- About 20 MB for the rules plus the card index. Open the deck checker while online to cache the files for casual offline games.
- A normal window. Private windows may block the storage that the rules need.

## Privacy and fair play

Online play starts with WebRTC. [PeerJS](https://peerjs.com) introduces players, and Google and Cloudflare STUN servers help find network routes. The browser can use direct connections or carry encrypted traffic through a TURN relay. Other players and connection services can learn your network address. The host's browser knows every hand, because it runs the game. The other players are only sent what their seat may see. Play with people you trust.

The HTTPS fallback uses a fresh P-256 key pair per attempt. The browsers exchange public keys through PeerJS and use Web Crypto ECDH and HKDF-SHA-256 to derive a queue ID and an AES-GCM key. Each direction has its own message counter. The exchange relies on the meeting service to route keys to the right peer. Keep the invite private. The relay receives ciphertext and routing metadata, including sizes, timing and network addresses. It never needs the table code or a decryption key. The API stops returning packets after 90 seconds. Acknowledgements remove delivered packets, and later writes clear expired rows. The hosting provider may retain logs and backups. The service limits traffic and queued data. If it is unavailable, direct play can still work.

Card names, printing requests and live searches go to Scryfall. Moxfield links request the corresponding deck from Moxfield. Guests share their chosen list with the host when ready. Deck storage, settings and match history are local. Voice uses WebRTC and requires microphone permission.

## Fan content

Tidehall is unofficial Fan Content permitted under the [Fan Content Policy](https://company.wizards.com/en/legal/fancontentpolicy). Not approved/endorsed by Wizards. Portions of the materials used are property of Wizards of the Coast. ©Wizards of the Coast LLC. It has to stay free.

The rules engine is free software under the AGPL and GPL, version 3 or later. Because Tidehall is shared together with it, this folder is offered under the [AGPL](LICENSE) as well. See [credits and licenses](NOTICE.txt) for the exact versions and their source.

## Development

There is no build step. Serve the repository root over HTTP and open `/apps/tidehall/`. The page reloads once on the first visit: the service worker has to add the two headers that let the rules share memory with their worker, which GitHub Pages cannot send.

| Part | Files |
| --- | --- |
| First page, decks, lobby | `play/app.js`, `library.js`, `decklib.js`, `home.css` |
| The table | `play/game.js` runs the screen, `table.js` draws it, `layout.js` works out where everything goes, `ask.js` puts questions to the player, `auto.js` decides which ones they never need to see, `story.js` writes the log, `over.js` holds the dialogs |
| Running a game | `play/host.js` keeps the list of answers, `engine.js` loads the rules, `worker.js` runs them, `answers.js` checks every answer, `danger.js` works out when a player was knocked out |
| Compatibility and editing | `play/compat.js`, `studio.js`, `studio.css`, `analysis.js`, `collection.js`, `csv.js` |
| Online and replay | `play/net.js`, `voice.js`, `viewer.js`, `events.js` |
| Visual and sound effects | `play/cues.js` detects visible changes, `effects.js` draws them, `sfx.js` synthesizes sounds with Web Audio, and `feedback.js` provides the controls and preview. |
| Board customization and bot decisions | `play/atmosphere.js`, `pilot.js` |
| Pictures and wording | `play/cards.js`, `face.js` |
| The rules themselves | `engine/` |

The rules engine is deterministic. The same seed and the same answers give the same game, so a take-back, a reload and a reconnect all replay the answers so far. On a computer with room for it, `shadow.js` keeps a second copy of a long game a few moves behind, so a take-back is quick there.

**Checks.** `node apps/tidehall/play/checks.mjs` tests the layout, the answer checks and the deck library, then plays short games with the real rules engine. With `--every-card` it also hands every card to the engine once. `node apps/tidehall/checks.mjs` covers the open table. Both need Node.js 22 or newer.

Run `node apps/tidehall/play/release-checks.mjs` for connection recovery, invite, replacement, storage, format and spectator privacy checks. Use `node apps/tidehall/play/checks.mjs 1 --four` for a four-seat simulation and resume check. Add `--practice`, `--tactical` or `--mixed` for alternative opponents and set `TIDEHALL_STEPS` for longer runs. The release audit (`node apps/tidehall/tools/set-audit.mjs`) compares recent paper releases to the local index. The [daily check](https://github.com/bftsystems/StudioShelf/actions/workflows/tidehall.yml) is scheduled for 11:41 UTC and looks back 14 days. The summary groups recent gaps by keyword. A keyword appearing on a blocked card does not necessarily cause the block. The report also records all blocked names in the installed catalogue, so older gaps remain visible after the release window closes. The downloadable `tidehall-coverage` JSON report includes the engine version, sets, dates, reasons and keywords. Reports are kept for 30 days. Updates that fail checks require manual review.

Run `node apps/tidehall/play/feedback-checks.mjs` to test visual and audio events, including repeat frames and concealed cards. Run `node apps/tidehall/play/engine-checks.mjs` to verify the version stamp, native Empower scripts, token creation, repeat loyalty increases, the corresponding effects and sideboard access. The [engine maintenance guide](ENGINE.md) covers source pins, updates, tests and rollback.

**Ready-made decks** are in `lists.bin`. See [the open table](OPEN-TABLE.md#development) for how to refresh it.
