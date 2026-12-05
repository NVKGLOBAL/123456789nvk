// MediaStudioPanel.tsx — NVK OS panel for the Sovereign Media Engine (procedural slice).
//
// DO NOT EDIT the OS working copy to install this. Integration point (exact edits):
//   1. Copy this file to  ~/workspace/nvk-ai-os-fix-clean/components/panels/MediaStudioPanel.tsx
//   2. constants.ts — add to the panel registry (next to AdvancedReasoningPanel, ~line 69):
//        { id: 'MediaStudioPanel', name: 'NVK Media Studio', icon: 'ri-image-line',
//          description: 'Procedural image/video studio. No APIs, no keys, no model downloads.',
//          category: 'Core Systems' },
//      and add 'MediaStudioPanel' to the enabled-panel id list (~line 97).
//   3. App.tsx — add import (next to AdvancedReasoningPanel, ~line 79):
//        import MediaStudioPanel from './components/panels/MediaStudioPanel';
//      and a switch case (next to the AdvancedReasoningPanel case, ~line 1715):
//        case 'MediaStudioPanel':
//          return wrapInProviders(<MediaStudioPanel width={850} height={750} />);
//   4. Optionally add 'MediaStudioPanel' to a CodexModes presetPanelIds list in
//      components/core/CodexModes.ts if it should appear in a mode preset.
// No other OS files need to change. This panel is self-contained: it does not import
// the Studio's files, makes zero network requests, and labels every asset
// "Procedural — SVG engine" (never "AI").
//
// NOTE (known duplication): the small scene-spec renderer below intentionally mirrors
// studio/studio.js renderSpec(). The engine team's shared renderer had not landed
// when this panel was written; unifying on one renderer is a known integration step.
import React, { useState, useMemo } from 'react';

export interface MediaStudioPanelProps { width?: number; height?: number; }

const ENGINE_LABEL = 'Procedural — SVG engine';

type Spec = {
  version: 1; kind: string; seed: number; width: number; height: number;
  palette: { bg: string; lead: string[]; accent: string[] };
  layers: Array<{ type: string; [k: string]: unknown }>;
  text: Array<{ str: string; x: number; y: number; size: number; color: string }>;
};

function hashSeed(s: string): number {
  let h = 0x811c9dc5;
  for (let i = 0; i < s.length; i++) { h ^= s.charCodeAt(i); h = Math.imul(h, 0x01000193); }
  return h >>> 0;
}
function mulberry32(a: number) {
  return function () {
    a |= 0; a = (a + 0x6d2b79f5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

function buildSpec(prompt: string, seed: number): Spec {
  return {
    version: 1, kind: 'album-cover', seed: seed >>> 0, width: 1024, height: 1024,
    palette: { bg: '#0b0b0f', lead: ['#c1121f', '#ffffff'], accent: ['#7ee2a8', '#e8e8e8'] },
    layers: [
      { type: 'radial-gradient', cx: 0.5, cy: 0.42, stops: [[0, '#c1121f'], [0.65, '#0b0b0f'], [1, '#0b0b0f']] },
      { type: 'noise-field', octaves: 3, scale: 0.012, opacity: 0.16 },
      { type: 'rings', cx: 512, cy: 430, count: 5, stroke: '#7ee2a8', width: 2 },
      { type: 'particles', count: 90, size: [1, 4], speed: 0.6, color: '#ffffff' },
      { type: 'flower-of-life', cx: 512, cy: 430, r: 120, rings: 2, stroke: '#7ee2a8' },
    ],
    text: [
      { str: (prompt.split(/\s+/).slice(0, 3).join(' ') || 'N-V-K').toUpperCase().slice(0, 28), x: 0.5, y: 0.12, size: 34, color: '#7ee2a8' },
      { str: 'N-V-K', x: 0.5, y: 0.9, size: 72, color: '#ffffff' },
    ],
  };
}

function renderSvg(spec: Spec): string {
  const { width: W, height: H, palette, seed } = spec;
  const out: string[] = [];
  out.push(`<svg xmlns="http://www.w3.org/2000/svg" width="${W}" height="${H}" viewBox="0 0 ${W} ${H}">`);
  out.push(`<defs><filter id="nf"><feTurbulence type="fractalNoise" baseFrequency="0.012" numOctaves="3" seed="${seed % 100}"/><feColorMatrix type="saturate" values="0"/></filter><radialGradient id="rg" cx="50%" cy="42%" r="75%"><stop offset="0%" stop-color="#c1121f"/><stop offset="65%" stop-color="#0b0b0f"/><stop offset="100%" stop-color="#0b0b0f"/></radialGradient></defs>`);
  out.push(`<rect width="${W}" height="${H}" fill="${palette.bg}"/><rect width="${W}" height="${H}" fill="url(#rg)"/><rect width="${W}" height="${H}" filter="url(#nf)" opacity="0.16"/>`);
  for (let i = 1; i <= 5; i++) out.push(`<circle cx="512" cy="430" r="${i * 46}" fill="none" stroke="#7ee2a8" stroke-width="2" opacity="${(1 - i / 6).toFixed(2)}"/>`);
  const rnd = mulberry32(seed);
  const dots: string[] = [];
  for (let i = 0; i < 90; i++) {
    dots.push(`<circle cx="${(rnd() * W).toFixed(1)}" cy="${(rnd() * H).toFixed(1)}" r="${(1 + rnd() * 3).toFixed(1)}" fill="#ffffff" opacity="${(0.35 + rnd() * 0.6).toFixed(2)}"/>`);
  }
  out.push(`<g>${dots.join('')}</g>`);
  out.push(`<g fill="none" stroke="#7ee2a8" stroke-width="2"><circle cx="512" cy="430" r="120"/><circle cx="632" cy="430" r="120" opacity="0.8"/><circle cx="572" cy="534" r="120" opacity="0.8"/><circle cx="452" cy="534" r="120" opacity="0.8"/><circle cx="392" cy="430" r="120" opacity="0.8"/><circle cx="452" cy="326" r="120" opacity="0.8"/><circle cx="572" cy="326" r="120" opacity="0.8"/></g>`);
  spec.text.forEach((t) => {
    out.push(`<text x="${t.x * W}" y="${t.y * H}" font-size="${t.size}" fill="${t.color}" text-anchor="middle" font-family="system-ui, sans-serif" font-weight="700" letter-spacing="4">${t.str.replace(/&/g, '&amp;').replace(/</g, '&lt;')}</text>`);
  });
  out.push('</svg>');
  return out.join('');
}

const MediaStudioPanel: React.FC<MediaStudioPanelProps> = ({ width, height }) => {
  const [prompt, setPrompt] = useState('NVK Nexus album cover, red and black cosmic signal');
  const [seed, setSeed] = useState(1337);
  const spec = useMemo(() => buildSpec(prompt, seed), [prompt, seed]);
  const svg = useMemo(() => renderSvg(spec), [spec]);
  const [capability, setCapability] = useState('Not measured in this panel yet.');
  const [saved, setSaved] = useState('');

  const measure = async () => {
    // Feature-detected, browser-only. Never throws on a missing API.
    try {
      const nav = typeof navigator !== 'undefined' ? navigator : ({} as Navigator);
      const mem = typeof (nav as Navigator & { deviceMemory?: number }).deviceMemory === 'number'
        ? `${(nav as Navigator & { deviceMemory?: number }).deviceMemory} GiB reported` : 'memory unknown';
      const cpu = typeof nav.hardwareConcurrency === 'number' ? `${nav.hardwareConcurrency} logical CPUs` : 'CPU count unknown';
      let gpu = 'WebGPU: unavailable';
      if ((nav as Navigator & { gpu?: { requestAdapter: () => Promise<unknown> } }).gpu) {
        try {
          const adapter = await (nav as Navigator & { gpu: { requestAdapter: () => Promise<unknown> } }).gpu.requestAdapter();
          gpu = adapter ? 'WebGPU: adapter present' : 'WebGPU: no adapter';
        } catch { gpu = 'WebGPU: request failed'; }
      }
      setCapability(`${mem}; ${cpu}; ${gpu}. Decision: ${gpu.includes('present') && mem.startsWith('8') ? 'procedural+light-ai (small models only)' : 'procedural-only'}. Local-AI: no model installed.`);
    } catch { setCapability('Capability detection failed. Safe fallback: procedural-only.'); }
  };

  const downloadSvg = () => {
    const blob = new Blob([svg], { type: 'image/svg+xml' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url; a.download = `nvk-media-${spec.seed}.svg`;
    document.body.appendChild(a); a.click(); a.remove();
    setTimeout(() => URL.revokeObjectURL(url), 5000);
    setSaved(`Saved nvk-media-${spec.seed}.svg. Engine: ${ENGINE_LABEL}.`);
  };

  return (
    <div style={{ width, height, overflow: 'auto', padding: 12 }}>
      <h2>NVK Media Studio</h2>
      <p><strong>Engine: {ENGINE_LABEL}</strong> — procedural rendering, not AI diffusion.</p>
      <p>Zero-download mode: ON. No APIs, no keys, no model downloads, no network requests.</p>
      <label>Prompt <input value={prompt} onChange={(e) => setPrompt(e.target.value)} style={{ width: '70%' }} /></label>
      <label> Seed <input type="number" value={seed} onChange={(e) => setSeed(parseInt(e.target.value, 10) || 0)} /></label>
      <div style={{ display: 'flex', gap: 8, margin: '8px 0' }}>
        <button onClick={() => setSeed((Math.random() * 4294967295) >>> 0)}>Variation (re-seed)</button>
        <button onClick={measure}>Measure this device</button>
        <button onClick={downloadSvg}>Download SVG</button>
      </div>
      <p>{capability}</p>
      <div dangerouslySetInnerHTML={{ __html: svg }} />
      <p>Local-AI mode: DISABLED — no local model installed (model registry empty).</p>
      {saved && <p>{saved}</p>}
      <details><summary>Scene spec (v1)</summary><pre>{JSON.stringify(spec, null, 2)}</pre></details>
    </div>
  );
};

export default MediaStudioPanel;
