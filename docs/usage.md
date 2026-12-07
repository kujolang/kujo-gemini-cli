# Installation and operation

Gemini controls extension installation, upgrades, disablement, conflict precedence and removal. The extension uses the name `kujo-gemini-cli` and server key `kujo`. If you already have a server keyed `kujo` in settings, Gemini gives the configured entry precedence. Check `gemini mcp list` and resolve the name collision using your normal host configuration. The extension never edits `GEMINI.md`, Gemini settings or workspace trust. Use the manifest's extension context and opt into individual workflows by invoking its skills.

```sh
gemini extensions list
gemini extensions update kujo-gemini-cli
gemini extensions uninstall kujo-gemini-cli
```

Local source upgrades compare manifest versions in Gemini CLI. Restart the host after changing extension files. Uninstall leaves local evidence and authorizations in `~/.kujo-gemini-cli`. Revoke the workspace authorization beforehand if you run the same installation again later. Use the terminal launcher in a checkout even after removing the native extension.

## Terminal API

Run the entry point from the workspace root. A workspace is the resolved current directory and its operating-system identity. Invoke it from the same root when viewing or revoking an authorization.

| Invocation | Effect |
| --- | --- |
| `doctor` | Check Kujo version and whether an authorization file is present. |
| `authorize RELATIVE_ARTIFACT SHA256` | Atomically write or replace the workspace's only authorization. |
| `revoke` | Remove the binding and preserve earlier receipts. |
| `verify` | Verify the authorized artifact and retain a receipt. |
| `runledger-list [CURSOR]` | Read up to 20 workspace RunLedger record IDs. Requires `validator-bind`. |
| `runledger-inspect RUN_ID` | Retain a bounded RunLedger status and usage summary with the source SHA-256. Requires `validator-bind`. |
| `factory-status SUBMISSION_ID` | Read owned Software Factory submission and run status. Requires a bound, valid native grant. |
| `factory-artifact-digest SUBMISSION_ID RUN_ID ARTIFACT` | Read the checksum of a scoped native textual artifact. Requires a bound, valid native grant. |
| `workcell-verify RUN_ID` | Check an existing Workcell run's manifest and receipt in `.workcell/runs/`. Requires `validator-bind`. |
| `foreman-change BASE_SHA HEAD_SHA` | Analyze two full Git commit IDs in an authorized standalone checkout using the pinned Foreman source. |
| `inspect RECEIPT_SHA256` | Check retained receipt bytes against the ID and read the receipt. |
| `headless PROMPT` | Validate the authorization, run Gemini CLI, and verify under the same binding. |
| `headless-resume RECEIPT_SHA256 PROMPT` | Resume the exact Gemini session recorded in a verification receipt and retain a linked check under the original binding. |
| `hooks-config SessionStart [SessionEnd]` | Output a Gemini settings fragment for selected optional POSIX session hooks. |

There is one JSON object on standard output. `ok` indicates whether the integration operation produced its result. Read `receipt.execution`, `receipt.verification`, `receipt.agent.completion` and the exit code to determine workflow outcome.

| Exit | Meaning |
| --- | --- |
| 0 | Operation succeeded. For verify or headless, the artifact passed and any observed Gemini run reported completion. |
| 1 | An artifact digest, Workcell integrity, PackWrite validation, or another deterministic verification failed. |
| 2 | Runtime, evidence, artifact access, Gemini status or tool error. |
| 3 | Operator authorization missing, invalid, changed, or the host reported an explicit block. |
| 64 | Invalid invocation or binding input. |
| 124 | Supervised execution timed out. |
| 130 | Operator cancelled execution. |

Gemini CLI's stream JSON is consumed internally. The wrapper publishes a single final JSON object. Use Gemini CLI directly for text, raw JSON, or streaming conversation output. In headless checks, the wrapper retains the observed Gemini session and model labels where present, host exit, tool error count and the independent artifact assessment. It discards prompt, conversation, raw diagnostics and model accounting. If the host terminates before returning a complete stream, inspect any receipts the session generated independently before rerunning.

To continue a saved Gemini session from CI or the terminal, pass the original verification receipt ID to `headless-resume`. Kujo validates the receipt and its workspace, checks that the artifact authorization is unchanged, and sends the observed UUID to Gemini's native `--resume` flag. A successful resume retains the same session UUID and the original receipt ID under `agent.resumed_from_receipt_id`. Gemini owns session storage and retention. This starts a new model turn using the saved conversation. [Gemini CLI session management](https://geminicli.com/docs/cli/session-management/)

## Optional session observations

Run `node "$EXT/src/host.mjs" hooks-config SessionStart SessionEnd` from the stable extension location. Select either event or both. Merge the returned `hooks` entries into Gemini user or trusted workspace settings alongside any existing hooks. Review the generated absolute command paths. Restart Gemini. To remove a hook, remove the entry named `kujo-session-start` or `kujo-session-end` from your existing settings. Update these entries if the extension or Node executable moves.

Hooks only record in a bound workspace and leave agent flow alone. Observation records use digest filenames under `~/.kujo-gemini-cli/observations/WORKSPACE_ID`. They contain no transcript or prompt. There is no hook for automatically running a model, starting verification or modifying approvals.

## Repository review, Dispatch and factory exports

- **Review.** Run `review-bind /absolute/cache [--ship]` from an owned standalone Git checkout. Use `review ABILITY_ID` or the corresponding Gemini command. PatchBrief and ChangeBucket are included. ShipCheck requires the extra switch, and its readiness result is in `receipt.summary.gate_passed`. Exit 0 indicates the scan ran successfully. Use `review-revoke` to remove the authorization. The full upstream receipt stays local in `reviews/WORKSPACE_ID/canonical`. `inspect` verifies both the Gemini receipt and its canonical attachment.
- **Dispatch.** Run `workflow-plan /absolute/cache PLAN.json` to validate and get the exact plan digest. Review the bytes and invoke `workflow-run /absolute/cache PLAN.json SHA256` from the operator terminal. Use `workflow-status RUN_ID` or Gemini's `kujo_workflow_status` to rehash retained state and trace. Only `kujo_artifact_sha256` steps are allowed. Example plans use `workflow.id`, `workflow.name`, `workflow.steps` and an `artifacts` map keyed by step ID. A step has `id`, `name`, `type: "tool"`, `tool_name: "kujo_artifact_sha256"` and `output_key` equal to its ID. Each artifact has a workspace-relative `path` and expected `sha256`. `depends_on` names earlier steps, and the optional `max_parallel_steps` is between one and four.
- **Factories.** Select a reviewed local export directory inside the current workspace. Use `factory-bind FACTORY_ID EXPORT_DIRECTORY MANIFEST_SHA256`, then `factory-verify FACTORY_ID` or `kujo_factory_verify`. Use `factory-revoke FACTORY_ID` to remove that binding. The verifier checks the manifest and its listed files and retains an integrity receipt. For the separate Software Factory controller interface, see the mission procedure below.
- **Replay.** Run `replay RECEIPT_SHA256` or use `kujo_replay` for an artifact-check receipt. The current binding must equal the original binding. It rechecks current bytes and links a new receipt to the old one.

The source-cache script downloads content-addressed reviewed archives. The adapter verifies the source trees again before review or Dispatch. Both execution paths also check the official runtime binary hash. No downloads occur during a tool call.

## CI

Run `verify` from a trusted CI job or `headless` when the operator intends a configured model call. Keep expected digests and approvals outside agent-writable input, and preserve the verification exit code when piping output. For persistent evidence, choose explicitly which receipt or report files to upload from the runner. In GitHub Actions or GitLab, retain them through normal artifact steps; do not attach your whole Gemini home. The repository workflow exercises the extension with a loopback fixture and prepares a checksummed archive.

The [release gate example](../examples/ci-gate.sh) runs the extension, canonical Eval and canonical ShipCheck in that order and preserves all three results. Use a fresh evidence directory outside the checkout. Run the example only with trusted Eval and ShipCheck source checkouts and an operator-controlled CI environment. Their pinned qualification revisions are in the delivery report. Eval emits a JUnit report, receipt and checksums for the example; arbitrary repository findings are outside this format. SARIF export is unavailable.

## Troubleshooting

- For `runtime_missing` or `runtime_incompatible`, run `kujo --version` from the terminal that starts Gemini and check the absolute directories on `PATH`.
- For a disconnected MCP server, check Gemini's extension and workspace trust status. Run `gemini mcp list` with the same workspace and compare `doctor` output.
- For `approval_required`, review the artifact and expected bytes as the operator and use `authorize`. A Gemini tool call cannot grant authorization.
- For receipt integrity errors, inspect the original local evidence copy. Missing or damaged evidence calls for a new run with a new ID if the operator chooses.


## Inline validators and local product tools

Run `validator-bind /absolute/cache` to enable the pinned validators and read-only product operations for this workspace. Use `kujo_validate` with the exact ID and an inline document of at most 4,000 characters. Available validators include Spec, Dispatch, Workcell, Dossier and VersionSeal record shapes, MCP manifest JSON, and bounded Eval and Redact checks. Dossier and VersionSeal take a record kind in `action`. Eval accepts only inline JSON shape and value checks.

With the same binding, `kujo_execute` runs Fence with the local policy, Concord's drift scan, a bounded count of recent RunLedger records, and canonical MCP repository profiling. These commands have fixed arguments and return summary receipts. Interpret the receipt's domain verdict separately from execution. Use `validator-revoke` to remove this access.

Gemini uses the pinned Kujo runtime and product sources directly. Review authorization, native validation and the built-in MCP server use the extension's own workspace state.

## Workspace RunLedger history

Use `/kujo:history` to find runs or `/kujo:history RUN_ID` to inspect an exact record. In terminal automation, read `receipt.summary.run_ids` from `runledger-list`. When `has_more` is true, use `next_cursor` as the next argument. Listing uses record filenames and does not validate their contents. Inspection limits records to 64 KiB and refuses symlinks through the workspace path. The projection includes the caller-recorded status and known token counts. That status carries the upstream record's meaning and supplies no independent verification verdict.

## Local CMS Abilities

Run a Kujo CMS service on loopback. Bind the current workspace using `node "$EXT/src/host.mjs" cms-bind PORT` and pass a JSON string containing the CMS bearer token on stdin. Keep the token out of command arguments, shell history and prompts. The binding stores it in an operator-owned private directory. Use `cms-revoke` to remove that binding. The integration sends authenticated requests only to `127.0.0.1` and never follows redirects.

Call the read-only `kujo_cms` tool with an exact CMS ID and a JSON document string. Use `cms-read ID` with the same JSON object on stdin in scripts. The running CMS validates input, verifies permissions and issues the receipt.

For an SEO write, pass the reviewed JSON input to `cms-request ID`. Exit 3 indicates that CMS requires approval. Review the invocation in CMS and obtain an approval using the canonical CMS approval endpoint. Pass a JSON object to `cms-apply ID` with the original `input`, `invocation_id`, `idempotency_key`, and CMS-issued `approval_id`. CMS owns approval expiry, consumption and idempotency. The integration returns the CMS receipt identity and status. If the result is unconfirmed, check CMS before retrying.

## Static site inspection and exports

Bind the pinned cache with `validator-bind`. The `kujo_ssg` tool accepts exact IDs and a JSON document string. Read operations use the pinned SSG helper and standard Python 3 and Bash. Site inspection uses the canonical Ability registry and requires matching definitions in the site's `abilities` directory. Source listing and validation accept an empty JSON object. For generated outputs supply a contained relative directory. Compare two outputs with `left` and `right`.

Run `node "$EXT/src/host.mjs" ssg-export output release.tar` from the site root to authorize a bounded archive of generated output. The canonical exporter creates a new file and rejects overwrites. Reports and archive checksums are emitted on stdout.

## Approved isolated runs

Run `validator-bind` with the pinned source cache first. Select a local Docker context supported by Workcell and a preloaded image. The host accepts the full Docker image ID. SSG images need Kujo, Bash, GNU date, tar, and `bc` for sharding. Foreman checks may need additional tools preinstalled in the image. Workcell uses a read-only image filesystem, a disposable copy of the exact source commit, resource limits, and network mode `none`.

```json
{
  "source_commit": "FULL_40_CHARACTER_GIT_COMMIT",
  "docker_context": "colima-kujo-workcell",
  "image": "sha256:FULL_64_CHARACTER_IMAGE_ID",
  "input": {"output": "public", "site_url": "https://example.test"}
}
```

```sh
node "$EXT/src/host.mjs" isolated-plan kujo.ssg.site.build plan.json
node "$EXT/src/host.mjs" isolated-run kujo.ssg.site.build plan.json REVIEWED_PLAN_SHA256
```

Use `isolated-authorize ID PLAN_FILE REVIEWED_PLAN_SHA256` to grant one Gemini `kujo_isolated` call. Pass the operation ID and digest to Gemini. Gemini's own tool permissions still apply. Unbound, consumed, or changed plans block. Headless scripts can use `isolated-run` directly.

For sharding add `shards` and `concurrency`. For Foreman checks supply `check_id` and `idempotency_key`. For bounded repair supply `idempotency_key` and an exact `proposal` with `path`, `expected_digest`, `find`, and `replace`. The supported rule corrects the canonical `threee` documentation typo. Review the resulting Workcell patch before applying it separately.

Use `kujo.gemini.workcell.run` for an operator-selected command array in the same isolated profile. Optional `artifacts` names up to eight exact relative paths. The JSON response retains the authoritative Workcell status, verified manifest digest, and authorized export checksums. Exit 1 indicates a failed workload or verification. Exit 2 indicates runtime or evidence failure. Exits 124 and 130 indicate timeout and cancellation.

For offline Dispatch, use operation `kujo.dispatch.workflow.run` with an input object containing `workflow` (the relative JSON path in the selected commit) and `topic` (a short text prompt). For example, commit the canonical `routed-review.json` and its sibling `routed-review.catalog.json` before creating the plan. Review every input, including fixture and tool declarations, before approving. The pinned CLI runs with fixture providers and no network. Inspect `dispatch.status` and the verified `dispatch.tar` for canonical state, trace and report files. A paused run blocks the terminal gate with exit 3 when the CLI returns a paused state successfully. A failed workload exits 1. Workflow completion supplies no release verdict.

## Delegate an advisory task and replay the response

Use `validator-bind` with the reviewed source cache. Run a trusted local Ollama server at `127.0.0.1:11434` with an installed GGUF model. The adapter does not pull models or use a cloud endpoint. Use an advisory or read-only role and review the exact task before approval. For example, save this as `delegate.json` in the workspace:

```json
{
  "agent_id": "chain.code-reviewer",
  "model": "qwen2.5-coder:1.5b-instruct",
  "task": {"objective": "Return a brief advisory review of a README typo."}
}
```

```sh
node "$EXT/src/host.mjs" delegate-plan delegate.json
node "$EXT/src/host.mjs" delegate-authorize delegate.json REVIEWED_PLAN_SHA256
node "$EXT/src/host.mjs" model-replay RECEIPT_SHA256
```

After authorization, ask Gemini to call `kujo_delegate` with the approved plan digest. Gemini's permissions also apply. For a terminal-triggered run use `delegate-run delegate.json REVIEWED_PLAN_SHA256` in place of issuing a Gemini grant. The result contains the receipt ID, source and provider revisions, model label and original response. Any model response remains advisory data. The role has no execution tools. Replay reads retained text from private workspace state and verifies both digests without contacting Ollama. Task fields and model responses can contain user-supplied data. Keep credentials out of plans and review receipts before sharing them.

## Export agent packages and run a Software Factory mission

Use `agent-export AGENT_ID`, `agent-export team.PACKAGE`, or `agent-export all` after binding the pinned cache. The command writes role instructions, skills, permission manifests, input and output schemas, and shared schemas into a private package directory. The checksum manifest identifies the source revision and every exported file. Export does not activate roles or configure a Gemini subagent.

Install Software Factory and its dependencies in a trusted external checkout of revision `8c9d6bc2c4716893fdc91d6e14815cd9f7eba92d`. Create its native owner-only control grant with the `prepare` action and private mission and state directories. Bind it with `factory-control-bind /absolute/factory /absolute/control.json`. Invoke `factory-prepare mission.txt` to freeze exact mission bytes and receive their SHA-256 and submission ID.

Call `kujo_factory_control` in Gemini with action `status` and the submission ID. For scoped evidence supply action `evidence` and the run ID from the canonical controller. Use `factory-control-revoke` to remove the local binding. Gemini mission preparation leaves the controller stopped. To submit from the terminal, prepare the mission under a native grant that already includes both `prepare` and `submit`. Run `factory-submit SUBMISSION_ID MISSION_SHA256` from the same workspace. The adapter runs the canonical offline doctor before starting the native controller. A failed preflight exits 3 and leaves the mission prepared. The operator controls provider credentials and budget. Inspect canonical run evidence for verification and release decisions even when the controller exits 0. Use `factory-status` to get the scoped run ID. Use `factory-artifact-digest` with an exact path under `artifacts/` to check bytes without exposing artifact text to Gemini. A controller inspected from a separate terminal may report uncertainty while its owned run reports running. When a canonical cancellation receipt confirms a mission timeout, the submitting terminal exits 124. Both read operations require the original native grant to remain valid.
