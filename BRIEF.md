# Fleets: the brief

This is what the Captain builds from. It sits at the root of the game's
repository as `BRIEF.md`. A person wrote it, and only a person changes it.

## The game

Fleets is a small strategy game in space, played in a browser with a mouse.
Planets build ships. You send ships to take more planets. You win when the
other side has no planets and no ships.

- **One screen, no scrolling, no menus to learn.** A match takes three to
  five minutes.
- **Planets** belong to you, to a rival, or to no one. Yours build ships
  steadily, bigger planets faster. Ships orbit the planet they belong to.
- **Sending ships** is the one thing you do: drag from your planet to any
  other, and part of its ships fly there. Sending from several planets at
  once takes one gesture.
- **Taking a planet:** ships that arrive at a planet that is not yours fight
  what orbits it, then wear down the planet itself, and it changes hands.
- **Ships fight on their own** when they meet. The player decides where they
  go, not whom they shoot.
- **Space is open.** No terrain, no walls, no pathfinding.

What makes it worth a second match is the kinds of ships: each has one
ability that changes when and where you would send it. No kind beats every
other, and none is useless.

### Feel

- Something moves within a tenth of a second of every click.
- You can tell at a glance who owns what, with colour and with shape, so a
  colour-blind player can too.
- A battle of 200 ships runs at 60 frames a second on an ordinary laptop.
- It says what just happened without words: a planet changing hands, a ship
  dying and a lost match each look like what they are.

## Ours alone

The kind of game is old, and anyone may make one. Everything in this one is
original:

- **No code from another game,** and none copied from memory. No library
  either: plain JavaScript, HTML and CSS.
- **No art, sound or font files.** Everything is drawn in code on a canvas.
- **No name from another game, film or book,** for ships, planets, sides or
  the game. Name a ship for what it does.
- Do not look up, describe or imitate a particular game's looks, levels,
  numbers or ship list.

## How the code is laid out

These are fixed, because the checks, the pictures and the video rely on them.

- **`game/`** is the whole game, and is published as it is. It runs from
  `game/index.html` on a plain file server, with no build step.
- **One file per ship** in `game/ships/`, with everything about that ship: its
  numbers, how it is drawn, and its ability. Adding a ship adds one file and
  its line in `game/ships/index.js`, and changes nothing else.
- **The rules know nothing of the screen.** They run in Node with no
  browser, in fixed steps of a sixtieth of a second, from a seed. The same
  seed and orders give the same match, every time.
- **`npm test`** runs every check with Node's own test runner, needs no
  network, installs nothing, and takes under a minute. It includes the
  computer playing itself.
- **`scenes.json`**, at the root, lists up to 12 fixed scenes, each `{"name",
  "seed", "ticks", "about"}`. `game/index.html?scene=NAME&seed=N&step=1`
  opens one standing still, and sets `window.fleets` to `{ready: true, tick,
  advance(n)}`, where `advance(n)` runs exactly `n` steps, draws once and
  returns the new tick. The same scene and seed always draw the same picture.
  A scene stays for good: a later round never renames or removes one.
- **`.github/CHECKS.md`** says which checks a change must pass, how to look
  at its pictures, and how to release.
- **`GUIDE.md`** tells a coder how to add a ship, with one worked example.
- **`swarm/`** is the Captain's: notes, backlog and log.
- **`.github/`** is a person's. No agent changes it.

## Round 1: it works

A person opens the page and plays a whole match with no instructions.

1. One map of about nine planets, the same for both sides, one kind of ship,
   you against one rival.
2. A rival that expands, defends and attacks well enough to beat someone who
   does nothing, and loses to someone who pays attention.
3. A start, an end that says who won and why, and a way to play again.
4. Everything under "How the code is laid out", with three scenes: the
   opening, a battle of at least 60 ships, and a planet changing hands.
5. Tests for the rules, for a match repeating from its seed, and for 20
   matches of the computer against itself that all end.

Not in round 1: a second kind of ship, sound, more maps, a settings page.

## Round 2: one finger

Everything a mouse can do, one finger can do, on a phone held sideways. Done.

## Round 3: worth stopping to watch

The player on round 1: it is too plain. They want compelling ships, planets
and explosions, and ships that sweep into orbit instead of snapping into it.

**The aim:** someone who sees ten seconds of this over a shoulder asks what it
is. Push the picture as far as it goes. The match itself does not change.

This round takes the place of the eight kinds of ships, which wait in the
backlog until the player asks for them.

### Three feelings

Every choice in this round serves one of these. When two ideas compete, take
the one that serves more of them.

1. **Grace.** Ships fly like things with mass. They bank, swing wide, settle
   and drift. Nothing appears, vanishes, jumps or turns on the spot.
2. **Weight.** A hit has light, force and an aftermath. One ship dying is a
   spark in the dark. A planet falling stops you for a second.
3. **Place.** It is one corner of space, with one sun. Its light falls the
   same way on every hull and every world.

### Where to start from

You have drawn this before. `looks/look-deepseek/`, on the branch
`look/look-deepseek`, is a battle drawn for another version of this game, with
pictures of it in `looks/look-deepseek/pictures/`. The player saw it beside
others with the names hidden, and called it great. **That is the bar, and the
starting point: bring it over and go past it. Do not start from nothing.** Its
page reads another game's rules, so it is there to read, not to run.

Keep what made it good: designed hulls with plating, canopy and engine pods;
marbled planets with a lit side and a night side; the warm sun at the upper
left; deep blue, violet and teal clouds; rings of light around a blast.

Fix what was weak in it:

- Trails like ladders, and ships that melt into one bar. This is a bug: `gl.js`
  never sets a hull group's `count` back to 0, so each frame draws every ship
  again on top of all the frames before, until its buffer is full.
- Counts so large that they hide the worlds, and hulls too dark to read when
  small.
- Worlds that differ mostly in their owner's colour, and that hide every ship
  passing in front of them.

Its counts are drawn as strokes, with no font (`overlay.js`). Bring that too.

It reads ships that each have a place of their own. This game's rules keep a
number of ships at each planet, so the drawing needs the next part first.

### Every ship is a ship: flight

Round 1 spreads a planet's ships evenly round a ring and works it out again
whenever the number changes. That is why they snap. In its place, a layer
between the rules and the drawing, `game/draw/flight.js`, gives each ship a
body that lasts: a number of its own, a place, a speed, a heading, a bank.

- It reads the match and never changes it. The rules still decide who fights,
  who dies and when a planet falls. The bodies act that out.
- It moves in the match's own steps, once for each tick, inside `advance` too,
  and takes chance from the seed and the ship's number. The same seed and tick
  give the same picture, however the ticks were run.
- The rules stop at a win, on that very tick. Flight and effects count their own
  steps on from there, on the page and in `advance`, or the last planet could
  never be seen to fall. Fleets on their way fly on and land: none hangs still.
- The rules forget a fleet's number when it lands, and do not say which ship
  died or who shot. Flight works that out from the tick before.
- For each side, the bodies at a planet or in a fleet are always as many as the
  rules say, up to 400 drawn in all. Past that, some bodies stand for more than
  one ship, and the count stays exact. A ship that has died is a wreck, and no
  longer counts.

**How a ship flies:**

- **Build.** A new ship rises from the planet's surface with a small flare and
  climbs into orbit. It does not pop up in the ring.
- **Orbit.** Ships circle for as long as they are there. Two or three rings,
  tilted a little, some nearer and some further, each ship at a slightly
  different speed and height. Ships pass behind the planet and come out again.
  When one joins or leaves, the others ease over to make room.
- **Leaving.** Ships peel off one after another over about half a second,
  engines brightening, swing round toward the target, and gather into a loose
  formation. The first ones move within a tenth of a second of the order. One
  that starts on the far side catches up on the way.
- **On the way.** They fly as a flock: close, never stacked, each a little out
  of step with the next.
- **Arriving.** This is the moment the player asked for. Ships come in off to
  one side, never straight at the middle. They brake, bank, and curve round the
  planet into the ring, going the way the ring already turns, and settle over
  one to two seconds. Their speed and heading change smoothly all the way.
- **Fighting.** Attackers break formation into short runs past the defenders
  and pull away. The rules have no shots, so these are for the eye alone, but
  every one has a ship that fired it and something it hits.
- **Dying.** When the rules take a ship, one that is in the fight dies, where it
  is. It tumbles, then bursts.

The rules move a fleet in a straight line at one speed, 55 a second, and land it
all at once. That stays. A body may stray from its fleet by about a planet's
width, more only while it leaves and arrives. It begins to curve round before
its fleet lands and is in the ring within two seconds after. The shortest trips
take 2 seconds, between worlds that nearly touch: there a ship goes from one
ring to the other in a single curve, with no formation between.

`npm test` checks it: the bodies match the rules' numbers at every tick of a
whole match; no living body goes faster than 140 a second, turns
more than 4 degrees in one tick, or changes speed with a jerk, through building,
leaving, arriving, a capture and a fight; and the same seed and tick give the
same bodies whether run one tick at a time or many.

### Ships

- A designed hull with parts you can name: nose, body, wings or booms, canopy,
  engines. Light and shadow across it from the sun. Engines that glow brighter
  when the ship speeds up. **A plain triangle, dart or arrowhead fails,**
  however good the glow round it.
- The two sides have different outlines, not only colours, so that someone who
  sees no colour can tell them apart at normal size. Blue is one slim hull with
  swept wings. Amber is two hulls side by side with a gap between. They are one
  kind of ship, with the same numbers.
- 20 to 26 of the picture's pixels long, on a picture 1280 wide, and at most 13
  across. They must read as ships at that size, not only close up.
- A trail is a soft taper, at most three ships long, that you can see the next
  ship through.

### Planets

- Round 1's worlds are 35 to 66 pixels wide, too small to be worlds. Draw them
  60 to 110 wide. This is for the eye only: the rules' sizes, and where a finger
  finds a planet, stay. One number in `game/theme.js` says how much larger, and
  flight uses it too, so that no ship flies through a world.
- Each of the nine is a world you could tell from the others with its colour
  taken away: banded gas, cracked ice, ocean and cloud, dry canyon, a lava
  crust, a ringed one. The seed decides the detail.
- They are round and lit: a bright side toward the sun, a soft edge to the
  night, a thin glow of air at the rim. They turn slowly, and clouds turn at
  their own speed.
- **Who owns one shows on the world itself,** as well as in the ring and the
  count: lights of the owner's colour on the night side, more of them on a
  bigger planet. A neutral world is dark.
- Bigger planets feel bigger: more detail, more lights, a wider glow.

### Hits, deaths and a planet falling

Each has three parts: a sharp start, a burst, and something left behind.

- **A shot:** a thin bright bolt with a small flash where it lands. Never a line
  that only blinks on.
- **A ship dying,** under a second: a white-hot point, a burst in its side's
  colour, a few pieces of hull that tumble and cool from white to red, a wisp of
  smoke. No two alike. A dozen together build up, and do not wash the screen
  white.
- **A planet under attack:** scorch marks that glow and fade, and air that
  flares where it is hit.
- **A planet falling,** about three seconds, the biggest moment in a match: the
  old lights go out, there is one held breath of dark, a ring of light races
  across the face of the world, a shock wave rolls outward and rocks the ships
  near it, and the new owner's lights come on, town by town.
- **The last planet:** all of that, larger and slower, and the camera leans in.
  The end screen waits until it has been seen, about four seconds, or for a tap.
  The match itself is over at once, and a win with no planet falling waits for
  nothing.

### The sky

Deep, not busy: three depths of stars, a few clouds of colour, the sun, and one
large quiet thing far off, such as a huge dim world or a broad band of dust.
Darker and calmer behind the planets, so that ships stand out. It drifts very
slowly.

### It is still a game, on a phone held sideways

This matters as much as everything above it.

- At a glance, in the thick of a battle, a colour-blind player can read who owns
  each planet, how many ships are there, and what is being attacked. Counts sit
  on a small dark badge at a planet's edge, over everything else, at least 26 of
  the picture's pixels tall, and never on top of each other.
- The drag wins against all of it: the planets you send from, the line, the
  target, and how many ships will go.
- The map stays still under a finger. The camera moves only at the start, at the
  end, and when no finger is down. A touch ends a camera move at once.
- 60 frames a second in a battle of 200 ships on an ordinary phone. The battle
  is drawn at no more than 1600 by 900, words and marks as sharp as the screen
  allows. When frames keep coming late, the battle drops to 1280 by 720, then to
  960 by 540; never in step mode. With `?dots=full` it draws as many dots as the
  screen has.
- Everything is made, and drawn once, before the start screen takes a tap.
  Nothing stutters the first time it is seen.
- Where WebGL2 is missing or fails, round 1's drawing takes over, with the new
  flight, and `?look=simple` asks for it.
- For someone whose system asks for less motion: no shake, no flash, no zoom.

WebGL2 and our own shaders are allowed. "Ours alone" holds as it is: no library,
and no art, sound or font file.

### Where it goes

- `game/draw/flight.js`: the bodies and how they fly.
- `game/draw/index.js`: what sets it all up, chooses the size to draw at, and
  falls back.
- `game/draw/ships.js`: hulls, engines, trails, shots, ships dying.
- `game/draw/worlds.js`: planets, a planet falling, the sky, the camera.
- `game/draw/marks.js`: counts, owners, the drag, and the words, on a canvas of
  their own above the battle.

`game/render.js` stays, as the simple look: given the bodies it draws those, and
without them it draws as it does now. `#game` already holds its 2D drawing, and
a canvas has one kind, so the battle gets a canvas of its own. The rules, the
rival, the touch controls and `scenes.json` stay as they are, and every test
still passes as it is written. How a ship is drawn in its own file in
`game/ships/` is for the simple look.

New canvases are made by the script or come after `#game` in the page, and let
every press through to it. The tests' page has no WebGL and little else of a
browser: whatever is missing there, the simple look takes over without an error.

### How to watch it

`.github/CHECKS.md`, "Watching it move", has the tool. The scenes for this round
are in `scenes.json`, each with a `motion`: `arrival`, `launch`, `close-fight`,
`planet-falls`, `last-planet` and `crowd`. They show round 1 now, which is the
"before".

- The renderer adds `window.fleets.look(x, y, width)`: from the next draw on,
  that part of the picture fills the canvas. Close-ups are blurred until then.
- Words may be missing from pictures made in an agent's sandbox. That is known
  and not the game's fault. Do not chase it: GitHub's pictures show them.
- Frame times come from a machine with no graphics card, where WebGL is slow.
  Later changes are held to the first renderer's own time. Stay under 40 draw
  calls a frame; the look needed 5.

### How it is scored

`art-director` watches it move and gives each of these 1 to 5. 3 is a good
browser game. 5 is a picture people send to a friend. Nothing merges with a
score under 4 for what it changed, with one way out: on a third try it merges if
it beats main and all can be read, but never with a ship that snaps or a plain
triangle. Flight has no way out. The renderer is scored on what it brings over:
its worlds and marks may be plain, since a change comes for each.

1. **Stop and look.** Would one still make a stranger ask what it is?
2. **Flight.** In `arrival` and `launch`, does every ship move as if it had
   mass? One ship that snaps, jumps or turns on the spot makes this a 1.
3. **Weight.** Does a hit feel like one, and is a planet falling far larger than
   a ship dying?
4. **One place.** Do ships, worlds, fire and sky look drawn by one hand, under
   one sun?
5. **Ships.** At a phone's size, are they ships, and are the two sides different
   ships? A plain triangle gets 1.
6. **Read at a glance.** At a phone's size: who owns what, how many, and who is
   winning?

2 and 6 matter most. If the beauty costs either, the beauty gives way.

Not in this round: sound, new kinds of ships, more maps, or anything that
changes who wins.

## Round 4: the player's call

Whatever the player asks for.

## What good looks like

A stranger plays it twice. If a thing on the list would not help with that,
it can wait.
