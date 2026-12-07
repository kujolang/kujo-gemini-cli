#!/bin/sh
# Used inside the network-disabled Workcell.
set -eu
[ "$1" = run ]
shift
exec kujo run --interpreter --isolated-imports --untrusted --allow-fs-read --allow-fs-write --allow-fs-delete --allow-clock --allow-env-read "$@"
