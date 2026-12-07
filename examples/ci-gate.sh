#!/bin/sh
# Run from the authorized workspace. Paths must point at trusted operator inputs.
set -eu
extension=$(CDPATH='' cd -- "$(dirname -- "$0")/.." && pwd -P)
: "${KUJO_EVAL_ROOT:?Set KUJO_EVAL_ROOT to an absolute reviewed Eval checkout}"
: "${KUJO_SHIPCHECK_ROOT:?Set KUJO_SHIPCHECK_ROOT to an absolute reviewed ShipCheck checkout}"
case "$KUJO_EVAL_ROOT:$KUJO_SHIPCHECK_ROOT" in
  /*:/*) ;;
  *) printf '%s\n' 'Both source roots must be absolute.' >&2; exit 64 ;;
esac
if [ "$#" -ne 1 ]; then
  printf '%s\n' 'Pass a new evidence directory.' >&2
  exit 64
fi
umask 077
mkdir "$1"
evidence=$(CDPATH='' cd -- "$1" && pwd -P)
workspace=$(pwd -P)

verify=0
node "$extension/src/host.mjs" verify > "$evidence/gate.json" || verify=$?
case "$verify" in
  0|1) ;;
  *) exit "$verify" ;;
esac
cp "$extension/examples/eval-suite.json" "$evidence/eval-suite.json"
evaluation=0
(
  cd "$evidence"
  kujo run --isolated-imports "$KUJO_EVAL_ROOT/main.kujo" run eval-suite.json \
    --output-dir eval --format junit --artifact-checksums --json > eval.json
) || evaluation=$?
readiness=0
kujo run --isolated-imports "$KUJO_SHIPCHECK_ROOT/shipcheck.kujo" gate \
  --dir "$workspace" --format json > "$evidence/shipcheck.json" || readiness=$?
if [ "$verify" -ne 0 ]; then exit "$verify"; fi
if [ "$evaluation" -ne 0 ]; then exit "$evaluation"; fi
exit "$readiness"
