#!/bin/bash
# Run only inside the network-disabled Workcell created for the reviewed plan.
set -euo pipefail
kind="$1"
output="$2"
shift 2
if [ "$kind" = "shards" ]; then
  export KUJO_BIN="/workspace/.kujo-gemini-job/kujo-offline"
  /bin/bash .kujo-gemini-job/build-parallel.sh "$@"
else
  .kujo-gemini-job/kujo-offline run ./build.kujo -- "$@"
fi
tar -cf .kujo-gemini-job/site.tar -- "$output"
