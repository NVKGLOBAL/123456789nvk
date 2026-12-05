// lib/deviceCapability.ts — device capability detection for local AI.
// Port of the NVK Sovereign Media Engine decision model
// (nvk-codexa-sovereign-media-engine/studio/capability.js), same thresholds,
// same reasons. Dependency-free, no network, never throws on missing APIs.
// Answers "could this hardware run a local model", never "one is installed".

export const DECISION = {
  PROCEDURAL_ONLY: 'procedural-only',
  PROCEDURAL_LIGHT_AI: 'procedural+light-ai',
  FULL_AI: 'full-ai',
} as const;

export type EngineDecision = (typeof DECISION)[keyof typeof DECISION];

export interface CapabilityProfile {
  version: number;
  environment: string;
  measuredAt: string;
  memoryGB: number | null;
  cpuCount: number | null;
  gpu: {
    webgpu: boolean;
    webgpuAdapter: {
      vendor: string | null;
      architecture: string | null;
      device: string | null;
      description: string | null;
    } | null;
    webgpuReason: string;
    webgl: boolean;
    webglRenderer: string | null;
  };
  storage: { available: boolean; quotaGB: number | null; usageGB: number | null; reason: string };
  codecs: { mediaRecorder: boolean; mediaRecorderTypes: string[]; webcodecs: boolean; videoEncoder: boolean };
  indexedDB: boolean;
  offlineCapable: boolean;
  decision: EngineDecision;
  decisionReasons: string[];
  localAI: { available: boolean; note: string };
}

export interface EngineDecisionResult {
  decision: EngineDecision;
  reasons: string[];
}

/**
 * Shared decision model. Pure function of a measured profile.
 * - full-ai: WebGPU adapter + >= 8 GiB RAM + >= 6 logical CPUs.
 * - procedural+light-ai: WebGPU adapter + >= 4 GiB RAM (small quantized model only).
 * - procedural-only: everything else (no GPU, low RAM, or WebGPU absent).
 * Local-AI modes additionally require a model actually installed; this
 * decision only answers "could this hardware run one".
 */
export function decideEngine(p: {
  memoryGB?: number | null;
  cpuCount?: number | null;
  gpu?: { webgpu?: boolean } | null;
}): EngineDecisionResult {
  const reasons: string[] = [];
  const mem = typeof p.memoryGB === 'number' ? p.memoryGB : null;
  const cpu = typeof p.cpuCount === 'number' ? p.cpuCount : null;
  const webgpu = !!(p.gpu && p.gpu.webgpu);

  if (!webgpu) reasons.push('No WebGPU adapter available.');
  if (mem === null) reasons.push('Device memory unknown (navigator.deviceMemory absent); assuming low.');
  else if (mem < 4) reasons.push(`Low memory: ${mem} GiB reported.`);
  if (cpu !== null && cpu < 4) reasons.push(`Few logical CPUs: ${cpu}.`);

  if (webgpu && mem !== null && mem >= 8 && cpu !== null && cpu >= 6) {
    return {
      decision: DECISION.FULL_AI,
      reasons: ['WebGPU adapter present.', `${mem} GiB RAM, ${cpu} logical CPUs — large local models plausible.`],
    };
  }
  if (webgpu && mem !== null && mem >= 4) {
    return {
      decision: DECISION.PROCEDURAL_LIGHT_AI,
      reasons: ['WebGPU adapter present.', `${mem} GiB RAM — small quantized models only; large video diffusion not recommended.`],
    };
  }
  if (reasons.length === 0) reasons.push('No GPU and/or insufficient memory for local AI; procedural engines only.');
  return { decision: DECISION.PROCEDURAL_ONLY, reasons };
}

function safe<T>(fn: () => T, fallback: T): T {
  try {
    const v = fn();
    return v === undefined ? fallback : v;
  } catch (_e) {
    return fallback;
  }
}

async function probeWebGPU(
  timeoutMs = 3000,
): Promise<{ supported: boolean; adapter: CapabilityProfile['gpu']['webgpuAdapter']; reason: string }> {
  if (typeof navigator === 'undefined' || !(navigator as unknown as { gpu?: unknown }).gpu) {
    return { supported: false, adapter: null, reason: 'navigator.gpu absent' };
  }
  try {
    const gpu = (navigator as unknown as { gpu: { requestAdapter: () => Promise<unknown> } }).gpu;
    const adapter = (await Promise.race([
      gpu.requestAdapter(),
      new Promise((resolve) => setTimeout(() => resolve(null), timeoutMs)),
    ])) as {
      info?: { vendor?: string; architecture?: string; device?: string; description?: string };
    } | null;
    if (!adapter) return { supported: false, adapter: null, reason: 'requestAdapter returned null or timed out' };
    const info = safe(() => adapter.info, null);
    return {
      supported: true,
      adapter: info
        ? {
            vendor: info.vendor || null,
            architecture: info.architecture || null,
            device: info.device || null,
            description: info.description || null,
          }
        : null,
      reason: 'WebGPU adapter acquired',
    };
  } catch (e: unknown) {
    return {
      supported: false,
      adapter: null,
      reason: 'requestAdapter threw: ' + (e instanceof Error ? e.message : String(e)),
    };
  }
}

function probeWebGL(): { supported: boolean; renderer: string | null } {
  if (typeof document === 'undefined') return { supported: false, renderer: null };
  return safe(() => {
    const c = document.createElement('canvas');
    const gl = (c.getContext('webgl2') || c.getContext('webgl')) as WebGLRenderingContext | null;
    if (!gl) return { supported: false, renderer: null };
    const ext = gl.getExtension('WEBGL_debug_renderer_info');
    const renderer = ext ? (gl.getParameter(ext.UNMASKED_RENDERER_WEBGL) as string | null) : null;
    return { supported: true, renderer: typeof renderer === 'string' ? renderer : null };
  }, { supported: false, renderer: null });
}

function probeCodecs(): CapabilityProfile['codecs'] {
  const out: CapabilityProfile['codecs'] = {
    mediaRecorder: false,
    mediaRecorderTypes: [],
    webcodecs: false,
    videoEncoder: false,
  };
  if (typeof window === 'undefined') return out;
  out.mediaRecorder = typeof window.MediaRecorder !== 'undefined';
  if (out.mediaRecorder && typeof window.MediaRecorder.isTypeSupported === 'function') {
    for (const t of ['video/webm;codecs=vp9', 'video/webm;codecs=vp8', 'video/webm', 'video/mp4']) {
      if (safe(() => window.MediaRecorder.isTypeSupported(t), false)) out.mediaRecorderTypes.push(t);
    }
  }
  out.videoEncoder = typeof window.VideoEncoder !== 'undefined';
  out.webcodecs = out.videoEncoder && typeof window.VideoDecoder !== 'undefined';
  return out;
}

async function probeStorage(): Promise<CapabilityProfile['storage']> {
  if (
    typeof navigator === 'undefined' ||
    !navigator.storage ||
    typeof navigator.storage.estimate !== 'function'
  ) {
    return { available: false, quotaGB: null, usageGB: null, reason: 'navigator.storage.estimate absent' };
  }
  try {
    const est = await navigator.storage.estimate();
    const toGB = (n: number | undefined): number | null =>
      typeof n === 'number' ? +(n / 1073741824).toFixed(2) : null;
    return { available: true, quotaGB: toGB(est.quota), usageGB: toGB(est.usage), reason: 'storage estimate returned' };
  } catch (e: unknown) {
    return {
      available: false,
      quotaGB: null,
      usageGB: null,
      reason: 'estimate threw: ' + (e instanceof Error ? e.message : String(e)),
    };
  }
}

/** Detect capabilities in this browser. Never throws; absent APIs are reported as absent. */
export async function detectCapabilities(): Promise<CapabilityProfile> {
  const nav = (typeof navigator !== 'undefined' ? navigator : {}) as Navigator & {
    deviceMemory?: number;
  };
  const webgpu = await probeWebGPU();
  const webgl = probeWebGL();
  const codecs = probeCodecs();
  const storage = await probeStorage();
  const profile: CapabilityProfile = {
    version: 1,
    environment: 'browser',
    measuredAt: new Date().toISOString(),
    memoryGB: safe(() => (typeof nav.deviceMemory === 'number' ? nav.deviceMemory : null), null),
    cpuCount: safe(() => (typeof nav.hardwareConcurrency === 'number' ? nav.hardwareConcurrency : null), null),
    gpu: {
      webgpu: webgpu.supported,
      webgpuAdapter: webgpu.adapter,
      webgpuReason: webgpu.reason,
      webgl: webgl.supported,
      webglRenderer: webgl.renderer,
    },
    storage,
    codecs,
    indexedDB: safe(() => typeof indexedDB !== 'undefined', false),
    offlineCapable: safe(() => (typeof nav.onLine === 'boolean' ? true : false), false),
    decision: DECISION.PROCEDURAL_ONLY,
    decisionReasons: [],
    localAI: {
      available: false,
      note: 'Decision is hardware-only. No local model is installed unless the model registry lists one.',
    },
  };
  const { decision, reasons } = decideEngine(profile);
  profile.decision = decision;
  profile.decisionReasons = reasons;
  return profile;
}
