# NVK OS ↔ CODEXA Shared-Memory Integration Contract
**Date:** 2026-12-02 · **Status:** client built + tested; live use BLOCKED on owner steps (below) · **No endpoint invented**

## What exists (verified, not assumed)

The CODEXA worker serves a shared-memory API (elite round 2026-11-27, `worker.js`):

| Call | Contract |
|---|---|
| `POST /memory/save` | Body `{ key, value, updatedAt? }`. Stores JSON `{ value, updatedAt }`. Value capped at 100 KB, keys at 128 chars, 200 items per key-holder. |
| `GET /memory/get?key=` | `200 { ok, key, value, updatedAt }`; missing key → `404 { error: 'not_found' }`. |
| `GET /memory/list` | `200 { ok, keys, count }` — keys with the worker's per-holder prefix stripped. |
| `POST /memory/delete` | Body `{ key }`. |

Auth: header `X-Codexa-Memory-Key` on every call. Missing/invalid → `401 memory_key_required`. Keys are scoped per memory key: two keys never see each other's items. No KV bound → every memory route answers `503 memory_not_configured` (the app falls back to local memory).

**Live verification 2026-12-02:** `GET https://codexa.nvkglobal.workers.dev/memory/list` with no key answers **401** — the route exists on the deployed worker (a missing route would 404). No authenticated live call has been made: no memory key exists yet, and one must never be invented.

## What the OS will call

Client: `lib/codexaMemory.ts` (`saveMemoryItem` / `getMemoryItem` / `listMemoryKeys` / `deleteMemoryItem`; tests `services/os_codexa_memory_test.ts`, mocked fetch, no network). The client JSON-encodes values, prefixes every OS key with `nvk-os:`, and fails honestly on 401 / 503 / network errors.

## Key scoping (the rule)

- **One key per owner/device.** The key is NvK's credential to create (Cloudflare-side: it is the value the worker uses to scope KV entries). The OS never generates, guesses, or shares one.
- **Session-only.** `setCodexaMemoryKey()` holds the key in module memory; `clearCodexaMemoryKey()` drops it. Never `localStorage` / `sessionStorage`, never logged, never in a URL — the same memory-only rule as provider keys (matrix program item 7).
- **No key → no call.** Every client call throws `MEMORY_KEY_NOT_SET` before any fetch runs.

## What the OS will store (first uses, NvK to confirm)

1. `nvk-os:prefs` — cross-device OS preferences (the values currently only in localStorage).
2. `nvk-os:capability-evidence-pointers` — ledger entry hashes so a second device can verify the same evidence chain.
3. Nothing sensitive: no provider keys, no tokens, no personal data — the worker stores values as given and the KV is shared infrastructure.

## Owner steps before live use (blocked, needs NvK)

1. **Confirm the KV binding** in Cloudflare (worker `CODEXA_MEMORY` namespace): if unbound, every call 503s with `MEMORY_NOT_CONFIGURED` and the OS reports it honestly.
2. **Issue one memory key** for the OS and hand it to the OS at runtime (typed in by NvK, session-only). Until then the client is built and tested but never calls live.
3. **Confirm the first stored items** (prefs first; evidence pointers second) — nothing is written until he says so.

## Failure modes (all honest, never silent)

| Live state | OS behaviour |
|---|---|
| No key set | `MEMORY_KEY_NOT_SET`, no network call |
| Key rejected (401) | `MEMORY_UNAUTHORIZED` |
| KV unbound (503) | `MEMORY_NOT_CONFIGURED` + Cloudflare remedy |
| Network down / timeout (15 s) | thrown error with the cause; local memory continues |
| Item missing (404) | `getMemoryItem` returns `null`, not an error |
