# Kujo for Gemini CLI

[![Version](https://img.shields.io/badge/version-0.9.2-black)](https://github.com/kujolang/kujo-gemini-cli/releases/tag/v0.9.2)
[![License](https://img.shields.io/badge/license-MIT-lightgrey)](LICENSE)
[![built with Kujo](https://img.shields.io/badge/built%20with-Kujo-white.svg)](https://github.com/kujolang/kujo)
[![Gemini CLI](https://img.shields.io/badge/Gemini%20CLI-0.71.1-black)](docs/delivery.md)

Run local verification and repository reviews from Gemini CLI. Kujo checks approved artifacts and saves receipts you can inspect later. In headless runs, the exit code tells CI whether the check passed, failed, or was blocked.

Version 0.9.2 passed native host tests on macOS with Gemini CLI 0.71.1 and scripted model responses. Live model runs use your Gemini CLI authentication. See the [verification report](docs/delivery.md) and [Google's Gemini CLI access update](https://developers.googleblog.com/an-important-update-transitioning-gemini-cli-to-antigravity-cli/).

## Install and check

Use Node.js **22 or later**, Gemini CLI **0.71.1**, and [Kujo **1.10.0**](https://github.com/kujolang/kujo/releases/tag/v1.10.0). Put all three on your `PATH`. Kujo requires no account.

Download the [archive](https://github.com/kujolang/kujo-gemini-cli/releases/download/v0.9.2/kujo-gemini-cli-0.9.2.tar.gz) and [SHA256SUMS](https://github.com/kujolang/kujo-gemini-cli/releases/download/v0.9.2/SHA256SUMS) into the same directory. Verify the archive before installing it.

```sh
shasum -a 256 -c SHA256SUMS &&
mkdir kujo-gemini-cli &&
tar -xzf kujo-gemini-cli-0.9.2.tar.gz -C kujo-gemini-cli &&
gemini extensions install "$PWD/kujo-gemini-cli"
```

The same install command works from a source checkout of this repository:

```sh
gemini extensions install "$PWD/kujo-gemini-cli"
```

Review Gemini’s prompts and restart any open sessions. In a trusted workspace, run `gemini mcp list` to check the connection or `/kujo:doctor` inside Gemini to check the runtime.

## Check an artifact

From your workspace, choose the expected bytes yourself and bind their SHA-256. This example sets the expected digest from a known-good fixture. For real automation, commit the expected digest or obtain it from your trusted build policy.

```sh
EXT=/absolute/path/to/kujo-gemini-cli
printf 'ready\n' > result.txt
EXPECTED=$(shasum -a 256 result.txt | cut -d ' ' -f 1)
node "$EXT/src/host.mjs" authorize result.txt "$EXPECTED"
node "$EXT/src/host.mjs" verify
```

Use `/kujo:verify` to run the same check through Gemini CLI. Pass a returned `receipt_id` to `node "$EXT/src/host.mjs" inspect RECEIPT_SHA256` or `/kujo:evidence RECEIPT_SHA256`. Changing `result.txt` causes the check to fail. `revoke` disables the workspace authorization while preserving receipts.

For headless Gemini CLI, use `node "$EXT/src/host.mjs" headless 'your task'`. This starts Gemini under its default approval mode and separately verifies the selected artifact. Gemini uses your configured model and authentication. Use `verify` to check the artifact without invoking a model.

## Run a canonical repository review

Provision the compatible sources from the extension directory:

```sh
"$EXT/scripts/review-cache.sh" /absolute/path/to/new-cache
```

From an operator-owned standalone Git checkout, bind that cache and authorize ShipCheck if needed:

```sh
node "$EXT/src/host.mjs" review-bind /absolute/path/to/new-cache --ship
node "$EXT/src/host.mjs" review kujo.patchbrief.changes.summarize
```

Inside Gemini, use `/kujo:review` or `/kujo:shipcheck`. The outputs include receipt IDs. [Operator guide](docs/usage.md#repository-review-dispatch-and-factory-exports)

## Build the capability catalog

From the extension directory run `node scripts/build-catalog.mjs /absolute/kujo-checkouts /absolute/verified-cache`. Provision the cache with `scripts/review-cache.sh`. The generator reads the pinned product manifests and local operation source paths recorded in the catalog and produces checksummed provenance.

## Documentation

- [Installation, operation, configuration, CI and troubleshooting](docs/usage.md)
- [Commands, skills, exact inventory and unavailable operations](docs/capabilities.md)
- [Architecture, policy and evidence](docs/security.md)
- [Source and platform audit](docs/audit.md)
- [Delivery report, demonstrations and release process](docs/delivery.md)
- [Changelog](CHANGELOG.md) and [MIT license](LICENSE)
