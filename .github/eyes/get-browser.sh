#!/usr/bin/env bash
# Puts Debian's headless Chromium in a folder and prints the command that
# runs it. Needs no root, so an agent can do it in its sandbox: apt picks the
# packages and checks their signatures, and dpkg-deb unpacks them.
#   get-browser.sh [folder]      default /tmp/fleets-browser
# It is about 100 MB to fetch, and a second run finds it there. Its one host
# is deb.debian.org.
set -euo pipefail
at=${1:-/tmp/fleets-browser}
if [ -x "$at/chrome" ]; then echo "$at/chrome"; exit 0; fi

new=$(mktemp -d "$at.XXXXXX")
trap 'rm -rf "$new"' EXIT
mkdir -p "$new"/{lists/partial,cache/archives/partial,root}
. /etc/os-release
signed="[signed-by=/usr/share/keyrings/debian-archive-keyring.gpg]"
cat > "$new/sources" <<SOURCES
deb $signed https://deb.debian.org/debian $VERSION_CODENAME main
deb $signed https://deb.debian.org/debian-security $VERSION_CODENAME-security main
SOURCES
apt=(apt-get -qq -o Dir::State::lists="$new/lists" -o Dir::Cache="$new/cache"
  -o Dir::Etc::sourcelist="$new/sources" -o Dir::Etc::sourceparts=/dev/null
  -o Acquire::Languages=none -o Acquire::Retries=3 -o Debug::NoLocking=1
  -o APT::Sandbox::User= -o DPkg::Post-Invoke= -o APT::Update::Post-Invoke=)
[ -z "${HTTPS_PROXY:-}" ] || apt+=(-o "Acquire::https::Proxy=$HTTPS_PROXY")
"${apt[@]}" update
"${apt[@]}" install -y --no-install-recommends --download-only chromium-headless-shell fonts-dejavu-core > /dev/null
for deb in "$new"/cache/archives/*.deb; do dpkg-deb -x "$deb" "$new/root"; done

# The libraries are not where the system looks, so the command says where.
libs=$(cd "$new/root" && find . -name '*.so*' -not -path './usr/lib/chromium/*' -printf '%h\n' | sort -u | sed 's|^\.||')
{
  echo '#!/bin/sh'
  echo "root='$at/root'"
  printf 'LD_LIBRARY_PATH='
  while read -r dir; do printf '$root%s:' "$dir"; done <<<"$libs"
  printf '\nexport LD_LIBRARY_PATH FONTCONFIG_SYSROOT="$root"\n'
  echo 'exec "$root/usr/lib/chromium/chromium-headless-shell" "$@"'
} > "$new/chrome"
chmod +x "$new/chrome"
rm -rf "$new/lists" "$new/cache" "$new/sources"
# Another run may have put it there meanwhile. Either will do.
mv -T "$new" "$at" 2> /dev/null || [ -x "$at/chrome" ]
echo "$at/chrome"
