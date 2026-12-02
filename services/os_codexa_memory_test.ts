/**
 * OS CODEXA shared-memory test (2026-12-02).
 *
 * Pure-module test — no server, no DOM, no live network, no real
 * memory key: every fetch is a mock. Verifies the client against the
 * worker contract in worker.js (CODEXA elite round 2026-11-27):
 *   POST /memory/save { key, value, updatedAt? }
 *   GET  /memory/get?key= -> { value, updatedAt } / 404 not_found
 *   GET  /memory/list -> { keys } (worker prefix stripped)
 *   POST /memory/delete { key }
 *   Header X-Codexa-Memory-Key on every call; 401 bad key, 503
 *   memory_not_configured (no KV bound), values capped at 100 KB.
 *
 * Key rule (matrix program item 7): the key lives in module memory
 * only, never persisted. Without a key every call fails honestly
 * with MEMORY_KEY_NOT_SET before any fetch runs — a key is never
 * invented.
 *
 * Live status, 2026-12-02: the route exists on the deployed worker
 * (GET /memory/list without a key answers 401 — a missing route
 * would 404). KV-bind status is UNVERIFIED and no authenticated
 * live call is made here: no key exists yet. See
 * NVK-OS-CODEXA-MEMORY-CONTRACT-2026-12-02.md.
 *
 * Run: npx tsx services/os_codexa_memory_test.ts
 * (coordinator wires it into `npm test`; it needs no server).
 */
import {
  CODEXA_MEMORY_HEADER,
  OS_MEMORY_KEY_PREFIX,
  setCodexaMemoryKey,
  clearCodexaMemoryKey,
  hasCodexaMemoryKey,
  osMemoryKey,
  saveMemoryItem,
  getMemoryItem,
  listMemoryKeys,
  deleteMemoryItem
} from '../lib/codexaMemory';

let failures = 0;
const check = (name: string, ok: boolean, detail = '') => {
  if (ok) {
    console.log(`  PASS ${name}`);
  } else {
    failures++;
    console.error(`  FAIL ${name} ${detail}`);
  }
};

interface CapturedCall {
  url: string;
  method: string;
  headers: Record<string, string>;
  body: string | null;
}

/** Mock fetch that records calls and answers per `respond`. */
function mockFetch(respond: (call: CapturedCall) => Response): typeof fetch {
  return (async (url: string, init: RequestInit = {}) => {
    const headers: Record<string, string> = {};
    const raw = init.headers as Record<string, string> | undefined;
    if (raw) for (const [k, v] of Object.entries(raw)) headers[k] = String(v);
    const call: CapturedCall = {
      url: String(url),
      method: (init.method || 'GET').toUpperCase(),
      headers,
      body: typeof init.body === 'string' ? init.body : null
    };
    return respond(call);
  }) as unknown as typeof fetch;
}

function jsonResponse(body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { 'Content-Type': 'application/json' }
  });
}

async function runTests() {
  const KEY = 'test-memory-key-aaaaaaaa';

  // Key naming + module-memory-only handling.
  check('OS keys carry the nvk-os: prefix', osMemoryKey('prefs') === `${OS_MEMORY_KEY_PREFIX}prefs`);
  check('an already-prefixed key is not double-prefixed', osMemoryKey('nvk-os:prefs') === 'nvk-os:prefs');
  {
    let message = '';
    try {
      osMemoryKey('   ');
    } catch (err) {
      message = err instanceof Error ? err.message : String(err);
    }
    check('empty key name is rejected', message.startsWith('MEMORY_KEY_REQUIRED:'), message);
  }
  {
    let message = '';
    try {
      osMemoryKey('x'.repeat(200));
    } catch (err) {
      message = err instanceof Error ? err.message : String(err);
    }
    check('over-long key is rejected before any fetch (worker caps at 128)', message.startsWith('MEMORY_KEY_TOO_LONG:'), message);
  }
  check('no key is set initially', hasCodexaMemoryKey() === false);
  {
    let fetchRan = false;
    const guardFetch = mockFetch(() => {
      fetchRan = true;
      return jsonResponse({ ok: true });
    });
    let message = '';
    try {
      await getMemoryItem('prefs', { fetchImpl: guardFetch });
    } catch (err) {
      message = err instanceof Error ? err.message : String(err);
    }
    check('no key → MEMORY_KEY_NOT_SET and no fetch runs', message.startsWith('MEMORY_KEY_NOT_SET:') && fetchRan === false, message);
  }

  setCodexaMemoryKey(KEY);
  try {
    check('key is held after set', hasCodexaMemoryKey() === true);

    // Save: path, header, body shape.
    {
      const calls: CapturedCall[] = [];
      const fetchImpl = mockFetch((call) => {
        calls.push(call);
        return jsonResponse({ ok: true });
      });
      const saved = await saveMemoryItem('prefs', { theme: 'dark' }, { fetchImpl });
      check('save returns the prefixed key', saved.key === 'nvk-os:prefs', saved.key);
      check('save POSTs /memory/save', calls.length === 1 && calls[0].url.endsWith('/memory/save') && calls[0].method === 'POST');
      check(
        'save sends the memory-key header and a JSON-encoded value',
        calls[0].headers[CODEXA_MEMORY_HEADER] === KEY &&
          JSON.parse(calls[0].body || '{}').key === 'nvk-os:prefs' &&
          JSON.parse(JSON.parse(calls[0].body || '{}').value).theme === 'dark',
        calls[0].body || ''
      );
    }

    // Get: round-trip + 404 → null.
    {
      const fetchImpl = mockFetch((call) => {
        if (call.url.includes('/memory/get?key=nvk-os%3Aprefs')) {
          return jsonResponse({ ok: true, key: 'nvk-os:prefs', value: JSON.stringify({ theme: 'dark' }), updatedAt: 123 });
        }
        return jsonResponse({ error: 'not_found' }, 404);
      });
      const got = await getMemoryItem<{ theme: string }>('prefs', { fetchImpl });
      check('get decodes the stored JSON value', got !== null && got.value.theme === 'dark' && got.updatedAt === 123, JSON.stringify(got));
      const missing = await getMemoryItem('never-saved', { fetchImpl });
      check('get of a missing key returns null (worker 404)', missing === null, JSON.stringify(missing));
    }

    // List: only OS keys survive the filter.
    {
      const fetchImpl = mockFetch(() => jsonResponse({ ok: true, keys: ['nvk-os:prefs', 'nvk-os:last-seen', 'other-app:thing'], count: 3 }));
      const keys = await listMemoryKeys({ fetchImpl });
      check(
        'list returns only nvk-os: keys',
        keys.length === 2 && keys.includes('nvk-os:prefs') && keys.includes('nvk-os:last-seen'),
        JSON.stringify(keys)
      );
    }

    // Delete.
    {
      const calls: CapturedCall[] = [];
      const fetchImpl = mockFetch((call) => {
        calls.push(call);
        return jsonResponse({ ok: true });
      });
      const deleted = await deleteMemoryItem('prefs', { fetchImpl });
      check(
        'delete POSTs /memory/delete with the prefixed key',
        deleted === true &&
          calls.length === 1 &&
          calls[0].url.endsWith('/memory/delete') &&
          JSON.parse(calls[0].body || '{}').key === 'nvk-os:prefs',
        calls[0].body || ''
      );
    }

    // Honest failures: 401 / 503.
    {
      const fetchImpl = mockFetch(() => jsonResponse({ error: 'memory_key_required' }, 401));
      let message = '';
      try {
        await listMemoryKeys({ fetchImpl });
      } catch (err) {
        message = err instanceof Error ? err.message : String(err);
      }
      check('a rejected key fails as MEMORY_UNAUTHORIZED (401)', message.startsWith('MEMORY_UNAUTHORIZED:'), message);
    }
    {
      const fetchImpl = mockFetch(() => jsonResponse({ error: 'memory_not_configured' }, 503));
      let message = '';
      try {
        await listMemoryKeys({ fetchImpl });
      } catch (err) {
        message = err instanceof Error ? err.message : String(err);
      }
      check(
        'an unbound KV fails as MEMORY_NOT_CONFIGURED (503) with the Cloudflare remedy',
        message.startsWith('MEMORY_NOT_CONFIGURED:') && message.includes('Cloudflare'),
        message
      );
    }
  } finally {
    clearCodexaMemoryKey();
  }
  check('clearing the key unsets it (session-only, never persisted)', hasCodexaMemoryKey() === false);
}

await runTests();

if (failures > 0) {
  console.error(`\n${failures} check(s) failed.`);
  process.exit(1);
}
console.log('\nAll OS CODEXA memory checks passed.');
