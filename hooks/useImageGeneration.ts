// hooks/useImageGeneration.ts
// React hook over lib/imageGeneration (matrix item image.generation,
// 2026-12-02). Replaces the dead usecloud_ai() calls in
// DreambloomGenesisPanel and CodexAvatarGeneratorPanel — that hook
// never existed, so both panels threw ReferenceError on mount while
// the build stayed green.
//
// Contract matches what the panels already expect: generateImage
// resolves to a displayable image URL string, and THROWS with the
// real reason on failure (both panels already catch and surface
// err.message). It never resolves null for a failure and never
// returns a placeholder. isGenerating tracks the in-flight run;
// a previous blob: URL created by this hook is revoked when a new
// image replaces it.
import { useCallback, useRef, useState } from 'react';
import { generateImageFromPrompt, resolveDisplayUrl } from '../lib/imageGeneration';

export function useImageGeneration(): {
  generateImage: (prompt: string) => Promise<string>;
  isGenerating: boolean;
} {
  const [isGenerating, setIsGenerating] = useState(false);
  const lastBlobUrl = useRef<string | null>(null);

  const generateImage = useCallback(async (prompt: string): Promise<string> => {
    setIsGenerating(true);
    try {
      const result = await generateImageFromPrompt(prompt);
      const url = resolveDisplayUrl(result);
      if (!url) {
        throw new Error(
          'IMAGE_DISPLAY_FAILED: the image bytes verified but no displayable URL could be made from them.'
        );
      }
      if (lastBlobUrl.current) {
        try {
          URL.revokeObjectURL(lastBlobUrl.current);
        } catch {
          // Revocation is best-effort; a stale blob: URL is harmless.
        }
        lastBlobUrl.current = null;
      }
      if (url.startsWith('blob:')) lastBlobUrl.current = url;
      return url;
    } finally {
      setIsGenerating(false);
    }
  }, []);

  return { generateImage, isGenerating };
}
