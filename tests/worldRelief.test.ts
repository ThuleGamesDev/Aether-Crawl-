import { describe, expect, it } from 'vitest';
import { readFileSync } from 'node:fs';
import { getWorldMaterial } from '../data/worldMaterials';
import { lightAtSprite, prepareWorldRelief, quantizeReliefLight, reliefGain } from '../services/worldRelief';

describe('world relief material contract', () => {
  it('registers only available maps and normalizes canonical paths', () => {
    const material = getWorldMaterial('/assets/maze/props/amphora.png');
    expect(material?.depth).toMatch(/amphora\.depth\.png$/);
    expect(material?.normal).toMatch(/amphora\.normal\.png$/);
    expect(getWorldMaterial('assets/maze/props/amphora.png')).toBe(material);
    expect(getWorldMaterial('/assets/maze/props/wall_torch.png')).toBeUndefined();
  });
  it('ships registered half-resolution PNGs with the expected channel layout', () => {
    const material = getWorldMaterial('/assets/maze/props/amphora.png')!;
    for (const [path, type] of [[material.depth,0],[material.normal,2]] as const) {
      const png = readFileSync(new URL('../public' + path, import.meta.url));
      expect(png.subarray(0,8).toString('hex')).toBe('89504e470d0a1a0a');
      expect(png.readUInt32BE(16)).toBe(181);
      expect(png.readUInt32BE(20)).toBe(181);
      expect(png[24]).toBe(8);
      expect(png[25]).toBe(type);
    }
  });
  it('lights the actual north and south loot-cache positions above the quantization threshold', () => {
    for (const [y,torchY] of [[3.5,3.11],[7.5,7.89]]) {
      const light = lightAtSprite(6.5,y,0,[{x:4.48,y:torchY,radius:3.2,intensity:0.95}]);
      expect(quantizeReliefLight(light).strength).toBeGreaterThan(0);
    }
  });
  it('falls back for mismatched UVs or missing maps before attempting a canvas read', () => {
    const image = (w: number, h: number) => ({ naturalWidth: w, naturalHeight: h } as HTMLImageElement);
    expect(prepareWorldRelief(image(362,362), image(181,181), image(180,181))).toBeNull();
    expect(prepareWorldRelief(image(362,362), image(181,100), image(181,100))).toBeNull();
    expect(prepareWorldRelief(image(362,362), image(0,0), image(0,0))).toBeNull();
  });
  it('preserves flat normals and original brightness when no light is applied', () => {
    const light = quantizeReliefLight({x:1,y:0,z:1,strength:1});
    expect(reliefGain(128,128,255,255,light)).toBeCloseTo(1);
    expect(reliefGain(255,128,128,255,{...light,strength:0})).toBe(1);
  });
  it('responds differently to opposite normals and uses depth as a bounded relief weight', () => {
    const light = quantizeReliefLight({x:1,y:0,z:1,strength:1});
    const near = reliefGain(218,128,218,255,light);
    const far = reliefGain(218,128,218,0,light);
    const opposite = reliefGain(38,128,218,255,light);
    expect(near).toBeGreaterThan(far);
    expect(far).toBeGreaterThan(1);
    expect(opposite).toBeLessThan(1);
    expect(opposite).toBeGreaterThanOrEqual(0.68);
  });
  it('quantizes stable light buckets and rejects invalid input', () => {
    const a = quantizeReliefLight({x:1,y:0.65,z:0.01,strength:0.8});
    const b = quantizeReliefLight({x:1.01,y:0.65,z:0.02,strength:0.81});
    expect(a).toEqual(b);
    expect(Math.hypot(a.x,a.y,a.z)).toBeCloseTo(1);
    expect(quantizeReliefLight({x:NaN,y:0,z:0,strength:1}).strength).toBe(0);
    expect(quantizeReliefLight({x:1,y:0,z:0,strength:0.01}).strength).toBe(0);
  });
  it('selects a nearby torch and rotates its direction with the camera', () => {
    const lights = [{x:0,y:1,radius:3,intensity:1},{x:20,y:20,radius:1,intensity:1}];
    const front = lightAtSprite(0,0,0,lights);
    const turned = lightAtSprite(0,0,Math.PI/2,lights);
    expect(front.strength).toBeGreaterThan(0);
    expect(front.x).toBeCloseTo(1);
    expect(turned.z).toBeCloseTo(-1);
    expect(lightAtSprite(100,100,0,lights).strength).toBe(0);
  });
});
