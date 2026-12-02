import { describe, expect, it } from 'vitest';
import { resolveAssetUrl } from '../services/assetUrl';

describe('public asset URL resolution', () => {
  it('keeps canonical root paths unchanged at the default Vite base', () => {
    expect(resolveAssetUrl('/assets/maze/hands/xiphos.png', '/')).toBe('/assets/maze/hands/xiphos.png');
  });

  it('places public assets under an embedded preview base path', () => {
    expect(resolveAssetUrl('/assets/maze/hands/xiphos.png', '/studio-preview/')).toBe('/studio-preview/assets/maze/hands/xiphos.png');
  });

  it('supports relative deployment bases and leaves external URLs untouched', () => {
    expect(resolveAssetUrl('/assets/maze/hands/xiphos.png', './')).toBe('./assets/maze/hands/xiphos.png');
    expect(resolveAssetUrl('https://cdn.example.test/texture.png', '/studio-preview/')).toBe('https://cdn.example.test/texture.png');
  });
});
