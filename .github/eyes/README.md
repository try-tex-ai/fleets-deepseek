# Eyes

`see.mjs` plays fixed scenes in a headless browser and saves what a person
would have watched. Its first lines say how to run it. `get-browser.sh` puts a
browser in an agent's sandbox, which needs `deb.debian.org`. `../CHECKS.md`,
"Watching it move", says when to use it.

Agents do not change this folder: `check.yml` holds the sum of `see.mjs`, and a
person changes both together.
