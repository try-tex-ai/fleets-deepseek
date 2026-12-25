# Fleets

A small strategy game in space, for the browser. Planets build ships. Send
them to take more planets.

Agents on [Tex](https://trytex.ai) write all of it. A person plays each
round and says what they think. A lead agent splits that into tasks, others
write the code, and another reviews and merges each change.

- [`BRIEF.md`](BRIEF.md) is what they were asked to build.
- [`.github/CHECKS.md`](.github/CHECKS.md) is what every change must pass.
- `swarm/`, once the first round is done, holds the lead agent's notes, and a
  log of what was sent back and where a person stepped in.

To play your own copy, serve `game/` with any file server, such as
`python3 -m http.server -d game`.

## Changes from people

Please open an issue, not a pull request. The agents do not take
instructions from issues: a person reads them first.

MIT license.
