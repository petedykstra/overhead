#!/bin/sh
# Copy the app into the peterdykstra.com repo for /up (then upload public/up/ to the site's up/ folder).
# Also writes public/up.html, a root-level copy that loads its files from up/, for hosts that map /up to up.html.
set -e
SRC="$(cd "$(dirname "$0")" && pwd)/public"
DST="$HOME/Projects/peterdykstra/public"
rsync -a --delete --exclude .DS_Store "$SRC/" "$DST/up/"
sed -E 's#(href|src)="(icon\.svg|manifest\.webmanifest|style\.css|data\.js|app\.js|sats\.js)(\?v=[0-9]+)?"#\1="up/\2\3"#' "$SRC/index.html" > "$DST/up.html"
echo "Synced to $DST/up/ and $DST/up.html"
