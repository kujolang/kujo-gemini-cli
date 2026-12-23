# Changelog

## 0.9.3 - 2026-12-23

- Pin Kujo 1.11.0 and verify the Linux binary in CI. Target Gemini CLI 0.71.1. Live model calls are outside this release check.

## 0.9.2

- Verify pinned Kujo source trees with bounded concurrent reads and cancellation.
- Process headless Gemini output as it arrives and retain receipt metadata without buffering the transcript.
- Reduce startup and catalog work by loading agent contracts on demand and reading only the needed catalog sections.
- Package the native extension for download with SHA-256 checksums and installation instructions.

## 0.9.1 candidate

- Resume a retained Gemini headless session under its original workspace authorization and link the new verification receipt.
- Report confirmed Software Factory mission timeouts as exit 124 from the submit command.

## 0.9.0 candidate

- List contained workspace RunLedger records and inspect an exact record by ID through the native history command and terminal.
- Read Software Factory status and textual artifact checksums through the canonical control session.
- Retain checksums, recorded status and observed token counts in a private RunLedger summary receipt. Omit prompts, commands, notes and repository paths.

## 0.8.0 candidate

- Run canonical Dispatch fixture workflows in network-disabled Workcell and retain the run bundle.
- Delegate one approved advisory task to a local Ollama model using canonical agent contracts. Verify and read the recorded response by SHA-256.
- Add an operator-only Software Factory submission route with canonical prerequisite checks and exact mission approval.

## 0.7.0 candidate

- Add Workcell-backed Foreman verification and repair, SSG build and sharded build, and operator-selected offline Workcell commands.
- Require exact reviewed plans and one-use operator grants for Gemini-triggered isolated runs.
- Verify canonical Workcell evidence and export checksums before reporting an isolated result.
- Export exact canonical agent packages, teams and shared schemas without changing Gemini permissions.
- Freeze operator-reviewed Software Factory missions through canonical control and read their scoped status and evidence from Gemini.

## 0.6.0 candidate

- Call all six canonical CMS Abilities through an operator-bound loopback service with CMS-owned receipts and request-bound SEO approvals.
- Add seven SSG inspections and validators plus operator-authorized artifact export.
- Add Foreman commit analysis and evaluation of supplied run evidence.

## 0.5.0 candidate

- Inspect complete canonical agent manifests and schemas, team membership, and Workflow catalog contracts.
- Validate Kujo handoffs and canonical agent inputs and outputs without running agents.
- Verify retained Workcell manifests and receipts, validate PackWrite packs and generated MCP manifests, and count configured Muzzle workflows.
- Package CI archives from the repository root and verify required entry points before upload.

## 0.4.0 candidate

- Source discovery directly from Kujo product contracts, Ability packs, and Gemini-owned tool bindings.
- Use built-in MCP and local Kujo product execution. Remove the additional gateway registration and its download.
- Add direct Fence, Concord, RunLedger and inline MCP validation routes.

## 0.3.0 candidate

- Generate the Ability inventory from pinned peer and product contracts. Preserve differing schema variants.
- Add native inline Spec, Dispatch, Workcell and Eval validation.
- Register optional authenticated Ability backends through Gemini's native MCP settings.
- Replace the earlier host-derived inventory and verifier.

## 0.2.0 candidate

- Execute canonical PatchBrief, ChangeBucket and opt-in ShipCheck under terminal-approved standalone repository bindings.
- Verify retained exports from five Kujo factory contracts using reviewed manifest digests.
- Replay deterministic artifact verification against a matching historical binding and retain the new receipt.
- Plan and run terminal-authorized Dispatch checksum workflows with independently inspectable state and trace.

## 0.1.0 candidate

- Add Gemini CLI commands, context, skills and a local MCP gateway.
- Add workspace-bound artifact verification, headless outcome reporting and checksummed receipts.
- Include the pinned Grok Build and Hermes comparison inventories and canonical agent registry.
- Add installation and uninstall fixtures, release gate examples and candidate packaging.
