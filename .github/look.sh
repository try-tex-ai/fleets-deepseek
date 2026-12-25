#!/usr/bin/env bash
# Gets the pictures GitHub took of a pull request, and prints their paths.
#   .github/look.sh 12        the pictures of pull request 12's newest commit
#   .github/look.sh main      main's, as of its newest commit
# Run it in a clone of this repository. It waits up to LOOK_WAIT seconds
# (100, inside an agent's two-minute limit on a command) for the newest
# commit's pictures, and fails when they do not come: run it again.
set -euo pipefail

what=${1:?usage: .github/look.sh <pull request number, or main>}
case $what in
  main) folder=main head=refs/heads/main ;;
  *[!0-9]*) echo "give a pull request number, or main" >&2; exit 2 ;;
  *) folder=pr/$what head=refs/pull/$what/head ;;
esac

cd "$(git rev-parse --show-toplevel)"
want=$(git ls-remote origin "$head" | cut -f1)
[ -n "$want" ] || { echo "there is no $what on GitHub" >&2; exit 1; }

until_s=$((SECONDS + ${LOOK_WAIT:-100}))
while :; do
  if said=$(git fetch -q --depth=1 origin +refs/heads/pictures:refs/pictures 2>&1) &&
    [ "$(git show "refs/pictures:$folder/commit" 2>/dev/null)" = "$want" ]; then
    break
  fi
  if [ "$SECONDS" -ge "$until_s" ]; then
    echo "no pictures of ${want:0:8} yet. Run this again, or see how its checks stand with 'gh pr checks'." >&2
    echo "A pull request that conflicts with main gets no checks until that is resolved." >&2
    [ -z "$said" ] || echo "$said" >&2
    exit 1
  fi
  sleep "${LOOK_EVERY:-10}"
done

out=$(mktemp -d)
git archive refs/pictures "$folder" | tar -x -C "$out"
echo "Pictures of ${want:0:8}:"
found=$(cd "$out/$folder" && find . -name '*.png' | sort | sed 's|^\./||')
[ -n "$found" ] || { echo "none: no scene drew, or there are none yet"; exit 0; }
while read -r p; do
  note=
  case $p in
    after/*) if cmp -s "$out/$folder/$p" "$out/$folder/before/${p#after/}"; then note='  (the same as main)'; fi ;;
  esac
  echo "$out/$folder/$p$note"
done <<<"$found"
