#!/bin/sh
# Run the canonical fixture engine within the network-disabled Workcell.
set -eu
workflow="/workspace/$1"
topic="$2"
cd /workspace/.kujo-gemini-job/dispatch
export DISPATCH_ROOT="$PWD"
export DISPATCH_OFFLINE_FIXTURE=true
export DISPATCH_ALLOW_ANY_CONFIG_PATH=true
dispatch_exit=0
kujo run --interpreter dispatch.kujo run "$topic" \
  --workflow-file "$workflow" --output-root outputs --non-interactive || dispatch_exit=$?
set -- outputs/run-*/state.json
test "$#" -eq 1 && test -f "$1"
kujo run --interpreter --untrusted ../dispatch-status.kujo < "$1" > ../dispatch-status.json
tar -cf ../dispatch.tar outputs
exit "$dispatch_exit"
