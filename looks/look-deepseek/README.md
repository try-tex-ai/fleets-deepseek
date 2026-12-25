# A look to start from

A battle drawn by DeepSeek for another version of this game. The player saw it
beside others, with the names hidden, and called it great.

**Read it, do not run it.** `main.js` imports the rules and scenes of that other
version, which are not here. Those rules give every ship a place of its own and
have shields and shots. This game's do not.

- `gl.js`: WebGL2. The sky and the worlds are one full-screen shader, then light
  behind the ships, two hull meshes, and light in front of them.
- `overlay.js`: the marks on a 2D canvas above. Digits and words are drawn as
  strokes (`GLYPHS`), so they need no font.
- `main.js`: turns the rules' events into effects, and steps them on after the
  match is over.

`pictures/`: 1 a battle, 2 ships, 3 a planet, 4 a fight, 5 the last planet
falling. In all five, one bug in `gl.js` was fixed first: `buildHullInstances`
never sets `hulls.blue.count` and `hulls.red.count` back to 0, so every ship is
drawn again on top of all the frames before. 6 shows it unfixed. The code here
still has it.
