// lib/codexaMemory.ts
// CODEXA shared-memory client for the OS (2026-12-02).
//
// The endpoint EXISTS: worker.js (CODEXA, elite round 2026-11-27)
// serves /memory/save, /memory/get, /memory/list, /memory/delete on
// https://codexa.nvkglobal.workers.dev, and the live worker answers
// 401 without the X-Codexa-Memory-Key header (verified 2026-12-02 —
// a missing route would 404). Keys are scoped per memory key: two
// keys never see each other's items.
//
// What is NOT verified live: whether a KV namespace is bound to the
// deployed worker. Without it the worker answers 503
// memory_not_configured; that needs NvK's Cloudflare check, and no
// authenticated live call is made here — no memory key exists yet,
// and one must never be invented. See
// NVK-OS-CODEXA-MEMORY-CONTRACT-2026-12-02.md for the full contract
// (key scoping, key naming, what the OS will store).
//
// Key handling follows the OS memory-only rule (matrix program item
// 7): the key lives in module memory only, set by the owner at
// runtime, never in localStorage/sessionStorage, never logged.
// Without a key every call fails honestly with
// MEMORY_KEY_NOT_SET — never with an invented key.
//
// Pure module: no DOM, no React, no spend. `fetchImpl` is injectable
// so tests use a mocked fetch and never touch the network.

import { CODEXA_WORKER_BASE } from './imageGeneration';

export const CODEXA_MEMORY_HEADER = 'X-Codexa-Memory-Key';
export const CODEXA_MEMORY_TIMEOUT_MS = 15_000;

/** OS keys live under this prefix so OS items never collide with
 *  CODEXA's own memory keys. Callers pass the short name; the
 *  client prefixes it. */
export const OS_MEMORY_KEY_PREFIX = 'nvk-os:';

type FetchFn = (input: string, init?: RequestInit) => Promise<Response>;

let memoryKey: string | null = null;

/** Owner-supplied key, held in memory only. Never persisted. */
export function setCodexaMemoryKey(key: string): void {
  memoryKey = typeof key === 'string' && key.length > 0 ? key : null;
}

export function clearCodexaMemoryKey(): void {
  memoryKey = null;
}

export function hasCodexaMemoryKey(): boolean {
  return memoryKey !== null;
}

export function osMemoryKey(name: string): string {
  const short = String(name || '').trim();
  if (short.length === 0) throw new Error('MEMORY_KEY_REQUIRED: a memory item needs a name.');
  const full = short.startsWith(OS_MEMORY_KEY_PREFIX) ? short : `${OS_MEMORY_KEY_PREFIX}${short}`;
  // The worker caps keys at 128 chars (400 otherwise) — fail here
  // with the reason instead of letting the save die remotely.
  if (full.length > 128) {
    throw new Error(`MEMORY_KEY_TOO_LONG: memory keys are capped at 128 chars, got ${full.length}.`);
  }
  return full;
}

function requireKey(): string {
  if (!memoryKey) {
    throw new Error(
      'MEMORY_KEY_NOT_SET: no CODEXA memory key is set for this session — ' +
        'the owner must supply one (it is never stored).'
    );
  }
  return memoryKey;
}

async function memoryFetch(
  path: string,
  init: RequestInit,
  fetchImpl: FetchFn
): Promise<Response> {
  const key = requireKey();
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), CODEXA_MEMORY_TIMEOUT_MS);
  try {
    return await fetchImpl(`${CODEXA_WORKER_BASE}${path}`, {
      ...init,
      signal: controller.signal,
      headers: { ...(init.headers || {}), [CODEXA_MEMORY_HEADER]: key }
    });
  } finally {
    clearTimeout(timer);
  }
}

function errorForStatus(res: Response, action: string): Error {
  if (res.status === 401) {
    return new Error(`MEMORY_UNAUTHORIZED: the memory key was rejected while trying to ${action} (HTTP 401).`);
  }
  if (res.status === 503) {
    return new Error(
      `MEMORY_NOT_CONFIGURED: the CODEXA worker has no KV namespace bound (${action} answered HTTP 503) — ` +
        'the owner must bind CODEXA_MEMORY in Cloudflare before shared memory works live.'
    );
  }
  return new Error(`MEMORY_REQUEST_FAILED: ${action} answered HTTP ${res.status}.`);
}

export interface MemorySaveResult {
  key: string;
  updatedAt: number;
}

/** Store one item. Values are JSON-encoded; anything JSON can hold. */
export async function saveMemoryItem(
  name: string,
  value: unknown,
  deps: { fetchImpl?: FetchFn } = {}
): Promise<MemorySaveResult> {
  const key = osMemoryKey(name);
  const fetchImpl: FetchFn = deps.fetchImpl ?? globalThis.fetch.bind(globalThis);
  const updatedAt = Date.now();
  const res = await memoryFetch(
    '/memory/save',
    {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ key, value: JSON.stringify(value), updatedAt })
    },
    fetchImpl
  );
  if (!res.ok) throw errorForStatus(res, 'save a memory item');
  return { key, updatedAt };
}

/** Read one item. Returns null when the key has never been saved. */
export async function getMemoryItem<T = unknown>(
  name: string,
  deps: { fetchImpl?: FetchFn } = {}
): Promise<{ value: T; updatedAt: number } | null> {
  const key = osMemoryKey(name);
  const fetchImpl: FetchFn = deps.fetchImpl ?? globalThis.fetch.bind(globalThis);
  const res = await memoryFetch(`/memory/get?key=${encodeURIComponent(key)}`, { method: 'GET' }, fetchImpl);
  if (res.status === 404) return null;
  if (!res.ok) throw errorForStatus(res, 'read a memory item');
  const body = (await res.json()) as { value?: unknown; updatedAt?: number };
  if (body.value === undefined || body.value === null) return null;
  let parsed: unknown = body.value;
  if (typeof body.value === 'string') {
    try {
      parsed = JSON.parse(body.value);
    } catch {
      parsed = body.value;
    }
  }
  return { value: parsed as T, updatedAt: typeof body.updatedAt === 'number' ? body.updatedAt : 0 };
}

/** List the OS item keys visible to the current memory key. */
export async function listMemoryKeys(deps: { fetchImpl?: FetchFn } = {}): Promise<string[]> {
  const fetchImpl: FetchFn = deps.fetchImpl ?? globalThis.fetch.bind(globalThis);
  const res = await memoryFetch('/memory/list', { method: 'GET' }, fetchImpl);
  if (!res.ok) throw errorForStatus(res, 'list memory keys');
  const body = (await res.json()) as { keys?: unknown };
  const keys = Array.isArray(body.keys) ? body.keys.filter((k): k is string => typeof k === 'string') : [];
  return keys.filter((k) => k.startsWith(OS_MEMORY_KEY_PREFIX));
}

/** Delete one item. Returns true when the worker confirms deletion. */
export async function deleteMemoryItem(
  name: string,
  deps: { fetchImpl?: FetchFn } = {}
): Promise<boolean> {
  const key = osMemoryKey(name);
  const fetchImpl: FetchFn = deps.fetchImpl ?? globalThis.fetch.bind(globalThis);
  const res = await memoryFetch(
    '/memory/delete',
    {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ key })
    },
    fetchImpl
  );
  if (!res.ok) throw errorForStatus(res, 'delete a memory item');
  return true;
}
