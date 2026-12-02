// lib/imageGeneration.ts
// Real image generation for the OS (matrix item image.generation,
// 2026-12-02). The capability threw IMAGE_ENGINE_NOT_CONNECTED and the
// two panels built for it (Dreambloom, Avatar) called usecloud_ai(), an
// identifier that exists nowhere in the repo — the creation loop was
// dead end-to-end while the build stayed green.
//
// This module wires CODEXA's proven /image path, in the same order
// CODEXA ships it (worker.js POST /image/generate, elite round
// 2026-11-27):
//   1. CODEXA worker /image/generate — Workers AI FLUX.1 Schnell
//      first; the worker itself falls back to Pollinations and says
//      which engine answered in the X-Image-Provider header. No key,
//      no spend, public POST.
//   2. Direct Pollinations GET — the exact URL shape CODEXA's
//      WebGPUImageService uses (image.pollinations.ai, model=flux,
//      nologo). This is the fallback when the worker is down or its
//      own fallback fails, so the OS never depends on one hop.
//
// Every returned image is verified, never trusted on headers alone:
// HTTP ok + content-type image/* + non-empty bytes + a known magic
// signature (PNG / JPEG / GIF / WebP). A failure at any step is an
// honest thrown error naming the provider and the status — never a
// placeholder, never a canned SVG with a fake model name (the old
// "nvk-diffusion-v1" pattern, deleted 2026-11-22).
//
// Pure module: no DOM, no React, no key, no spend. `fetchImpl` is
// injectable so tests use a mocked fetch and never touch the network.
// The worker path returns raw bytes with no stable URL —
// resolveDisplayUrl() turns a result into something an <img> can
// show (the Pollinations URL when there is one, else a blob: URL).

// Mirrors NVK_GATEWAY_BASE in context/LocalLLMContext.tsx. Kept as a
// local constant so this pure module does not import the React
// context chain; if the worker host ever moves, change both.
export const CODEXA_WORKER_BASE = 'https://codexa.nvkglobal.workers.dev';
export const CODEXA_IMAGE_ENDPOINT = `${CODEXA_WORKER_BASE}/image/generate`;

export const IMAGE_TIMEOUT_MS = 60_000;
export const IMAGE_DEFAULT_SIZE = 1024;
export const IMAGE_MIN_SIZE = 256;
export const IMAGE_MAX_SIZE = 2048;

export interface ImageGenerationInput {
  prompt: string;
  width?: number;
  height?: number;
  /** Fixed seed for a reproducible image; random when omitted. */
  seed?: number;
}

export interface GeneratedImage {
  /** Displayable URL when the image has one (Pollinations path). Null
   *  on the worker path — the bytes are the artifact there. */
  imageUrl: string | null;
  /** Verified image bytes. Never stored in the ledger (size); the
   *  registry result carries byteLength + contentType instead. */
  imageBytes: Uint8Array;
  /** 'workers-ai' | 'pollinations' — from the X-Image-Provider
   *  header on the worker path, 'pollinations' on the fallback. */
  provider: string;
  model: string;
  seed: number;
  width: number;
  height: number;
  byteLength: number;
  contentType: string;
}

type FetchFn = (input: string, init?: RequestInit) => Promise<Response>;

export function buildPollinationsUrl(prompt: string, seed: number, width: number, height: number): string {
  return (
    `https://image.pollinations.ai/prompt/${encodeURIComponent(prompt)}` +
    `?seed=${seed}&width=${width}&height=${height}&nologo=true&model=flux`
  );
}

function clampSize(value: number | undefined): number {
  if (typeof value !== 'number' || !Number.isFinite(value)) return IMAGE_DEFAULT_SIZE;
  return Math.min(IMAGE_MAX_SIZE, Math.max(IMAGE_MIN_SIZE, Math.round(value)));
}

function randomSeed(): number {
  return Math.floor(Math.random() * 1_000_000);
}

/** Magic-byte sniff. Returns the real content type or null. */
export function sniffImageContentType(bytes: Uint8Array): string | null {
  if (bytes.length >= 8 && bytes[0] === 0x89 && bytes[1] === 0x50 && bytes[2] === 0x4e && bytes[3] === 0x47) {
    return 'image/png';
  }
  if (bytes.length >= 3 && bytes[0] === 0xff && bytes[1] === 0xd8 && bytes[2] === 0xff) {
    return 'image/jpeg';
  }
  if (
    bytes.length >= 6 &&
    bytes[0] === 0x47 && bytes[1] === 0x49 && bytes[2] === 0x46 && bytes[3] === 0x38
  ) {
    return 'image/gif';
  }
  if (
    bytes.length >= 12 &&
    bytes[0] === 0x52 && bytes[1] === 0x49 && bytes[2] === 0x46 && bytes[3] === 0x46 &&
    bytes[8] === 0x57 && bytes[9] === 0x45 && bytes[10] === 0x42 && bytes[11] === 0x50
  ) {
    return 'image/webp';
  }
  return null;
}

async function fetchWithTimeout(
  fetchImpl: FetchFn,
  url: string,
  init: RequestInit,
  timeoutMs: number
): Promise<Response> {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  try {
    return await fetchImpl(url, { ...init, signal: controller.signal });
  } finally {
    clearTimeout(timer);
  }
}

async function verifyImageResponse(
  res: Response,
  provider: string
): Promise<{ bytes: Uint8Array; contentType: string }> {
  if (!res.ok) {
    throw new Error(`IMAGE_PROVIDER_FAILED: ${provider} answered HTTP ${res.status}.`);
  }
  const headerType = (res.headers.get('content-type') || '').split(';')[0].trim().toLowerCase();
  const buffer = await res.arrayBuffer();
  const bytes = new Uint8Array(buffer);
  if (bytes.length === 0) {
    throw new Error(`IMAGE_NOT_VERIFIED: ${provider} returned zero bytes.`);
  }
  const sniffed = sniffImageContentType(bytes);
  if (!sniffed) {
    throw new Error(
      `IMAGE_NOT_VERIFIED: ${provider} returned bytes with no known image signature` +
        (headerType ? ` (claimed ${headerType}).` : '.')
    );
  }
  if (headerType && !headerType.startsWith('image/')) {
    throw new Error(`IMAGE_NOT_VERIFIED: ${provider} claimed ${headerType} but the bytes are ${sniffed}.`);
  }
  return { bytes, contentType: sniffed };
}

/**
 * Generate one image. Worker first, direct Pollinations fallback.
 * Throws on every failure path with the provider and the cause — a
 * caller that catches this must surface the message, never substitute
 * a placeholder image.
 */
export async function generateImage(
  input: ImageGenerationInput,
  deps: { fetchImpl?: FetchFn; timeoutMs?: number } = {}
): Promise<GeneratedImage> {
  const prompt = typeof input?.prompt === 'string' ? input.prompt.trim() : '';
  if (prompt.length === 0) {
    throw new Error('IMAGE_PROMPT_REQUIRED: an image needs a prompt — none was provided.');
  }
  const width = clampSize(input.width);
  const height = clampSize(input.height);
  const seed = typeof input.seed === 'number' && Number.isFinite(input.seed) ? Math.floor(input.seed) : randomSeed();
  const fetchImpl: FetchFn = deps.fetchImpl ?? globalThis.fetch.bind(globalThis);
  const timeoutMs = deps.timeoutMs ?? IMAGE_TIMEOUT_MS;

  // Attempt 1 — CODEXA worker (Workers AI FLUX first, Pollinations
  // fallback inside the worker; X-Image-Provider says which answered).
  let workerError: Error | null = null;
  try {
    const res = await fetchWithTimeout(
      fetchImpl,
      CODEXA_IMAGE_ENDPOINT,
      {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ prompt })
      },
      timeoutMs
    );
    const { bytes, contentType } = await verifyImageResponse(res, 'codexa-worker');
    const provider = res.headers.get('X-Image-Provider') || 'workers-ai';
    return {
      imageUrl: null,
      imageBytes: bytes,
      provider,
      model: provider === 'workers-ai' ? '@cf/black-forest-labs/flux-1-schnell' : 'flux',
      seed,
      width,
      height,
      byteLength: bytes.length,
      contentType
    };
  } catch (err) {
    workerError = err instanceof Error ? err : new Error(String(err));
  }

  // Attempt 2 — direct Pollinations (the exact URL CODEXA uses).
  // The prompt/seed/size go in the URL, so the returned image IS the
  // URL — displayable, stable, re-fetchable.
  const pollinationsUrl = buildPollinationsUrl(prompt, seed, width, height);
  try {
    const res = await fetchWithTimeout(fetchImpl, pollinationsUrl, { method: 'GET' }, timeoutMs);
    const { bytes, contentType } = await verifyImageResponse(res, 'pollinations');
    return {
      imageUrl: pollinationsUrl,
      imageBytes: bytes,
      provider: 'pollinations',
      model: 'flux',
      seed,
      width,
      height,
      byteLength: bytes.length,
      contentType
    };
  } catch (pollinationsError) {
    const reason = pollinationsError instanceof Error ? pollinationsError.message : String(pollinationsError);
    throw new Error(
      `IMAGE_GENERATION_FAILED: worker failed (${workerError?.message ?? 'unknown'}) ` +
        `and Pollinations fallback failed (${reason}). No image was produced.`
    );
  }
}

/** Convenience wrapper for the common case: prompt in, result out. */
export async function generateImageFromPrompt(
  prompt: string,
  deps: { fetchImpl?: FetchFn; timeoutMs?: number } = {}
): Promise<GeneratedImage> {
  return generateImage({ prompt }, deps);
}

/**
 * Turn a generated image into a src an <img> can show. The
 * Pollinations URL is used as-is; worker bytes become a blob: URL.
 * DOM-guarded — returns null where Blob/URL are unavailable instead
 * of throwing, so the registry can report the failure honestly.
 */
export function resolveDisplayUrl(result: GeneratedImage): string | null {
  if (result.imageUrl) return result.imageUrl;
  try {
    const g = globalThis as unknown as {
      Blob?: typeof Blob;
      URL?: { createObjectURL?: (blob: Blob) => string };
    };
    if (typeof g.Blob === 'function' && typeof g.URL?.createObjectURL === 'function') {
      const blob = new g.Blob([result.imageBytes as unknown as BlobPart], { type: result.contentType });
      return g.URL.createObjectURL(blob);
    }
  } catch {
    return null;
  }
  return null;
}
