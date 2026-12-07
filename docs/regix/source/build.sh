#!/usr/bin/env bash
# Rebuilds both drafts in docs/regix/ from the scripts in this folder.
# Needs: python3 with lxml (PYTHON=/path/to/python to pick one) and node with the `docx` package
# (NODE_PATH=/path/to/node_modules if it is not installed nearby).
# The template copy used here has Word's fragmented text runs merged, so the fill script can find whole phrases;
# 2024_Prilozhenie_4.v1_official-template.docx is the file exactly as downloaded.
set -euo pipefail
HERE="$(cd "$(dirname "$0")" && pwd)"
OUT="$(dirname "$HERE")"
PYTHON="${PYTHON:-python3}"
WORK="$(mktemp -d)"
trap 'rm -rf "$WORK"' EXIT

"$PYTHON" -c "import sys, zipfile; zipfile.ZipFile(sys.argv[1]).extractall(sys.argv[2])" \
  "$HERE/2024_Prilozhenie_4.v1_runs-merged.docx" "$WORK/p4"
"$PYTHON" "$HERE/fill_prilozhenie4.py" "$WORK/p4/word/document.xml" "$WORK/p4/word/document.xml"
rm -f "$OUT/Prilozhenie-4_El-end-Di_DRAFT.docx"
(cd "$WORK/p4" && zip -XrDyq "$OUT/Prilozhenie-4_El-end-Di_DRAFT.docx" .)

node "$HERE/make_poa.js" "$OUT/Palnomoshtno_RegiX_DRAFT.docx"
zip -d "$OUT/Palnomoshtno_RegiX_DRAFT.docx" '*/' >/dev/null 2>&1 || true
echo "Rebuilt both drafts in $OUT"
