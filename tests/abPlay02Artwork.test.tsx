import React from 'react';
import { readFileSync } from 'node:fs';
import { floorContent } from '../autobattler/run/play04';
import { itemBoardArtworkPath } from '../presentation/autobattler/itemArtwork';
import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it } from 'vitest';
import { applyCommand, createInventoryState, type InventoryState, type Rotation } from '../autobattler/inventory';
import { content } from '../autobattler/run/play01';
import { Board } from '../presentation/autobattler/play/Board';
import { artworkBounds, combatCueAnchorCell, footprintMaskDataUrl, footprintMaskSvg, ItemArtworkLayer } from '../presentation/autobattler/ItemArtworkLayer';

function place(state: InventoryState, instanceId: string, definitionId: string, x: number, y: number, rotation: Rotation = 0): InventoryState {
  const result = applyCommand(state, {
    type: 'Place', instance: { instanceId, definitionId, tier: 1 }, anchor: { x, y }, rotation,
  }, content.inventoryRegistry, content.inventoryRules);
  if (!result.ok) throw new Error(`${instanceId}: ${result.code} ${result.diagnostic}`);
  return result.state;
}

function sixItems(): InventoryState {
  let state = createInventoryState();
  state = place(state, 'fixture-laurel', 'purifying_laurel', 0, 0);
  state = place(state, 'fixture-flask', 'ambrosia_flask', 0, 1);
  state = place(state, 'fixture-kopis', 'bronze_kopis', 2, 0);
  state = place(state, 'fixture-xiphos', 'bronze_xiphos', 3, 0);
  state = place(state, 'fixture-fang', 'venom_fang', 4, 0);
  state = place(state, 'fixture-aspis', 'bronze_aspis', 4, 2);
  return state;
}

describe('AB-PLAY02 polyomino item art', () => {
  it('ships six new alpha PNGs at the canonical sizes of the playable footprints', () => {
    for (const id of ['ember_wand','thunderstone','wind_bell','cinder_charm','zeus_conduit','aeolus_token']) {
      const definition = floorContent.inventoryRegistry.get(id)!;
      const path = itemBoardArtworkPath(definition.iconAssetId ?? id)!;
      expect(path).toMatch(/^\/assets\/maze\/items\/polyomino\/.*\.png$/);
      const bytes = readFileSync(`public${path}`);
      const size = artworkBounds(definition.footprint)!;
      expect(bytes.subarray(0,8).toString('hex')).toBe('89504e470d0a1a0a');
      expect([bytes.readUInt32BE(16),bytes.readUInt32BE(20)]).toEqual([size.width*128,size.height*128]);
      expect(bytes[25],`${id} PNG color type must have alpha`).toBe(6);
    }
  });

  it('creates an alpha mask from canonical footprint cells and preserves the L cutout', () => {
    const lShape = [{ x: 1, y: 1 }, { x: 0, y: 0 }, { x: 1, y: 0 }];
    const svg = footprintMaskSvg(lShape)!;
    expect(svg).toContain('viewBox="0 0 2 2"');
    expect(svg.match(/<rect /g)).toHaveLength(3);
    expect(svg).toContain('<rect x="0" y="0" width="1" height="1"/>');
    expect(svg).toContain('<rect x="1" y="0" width="1" height="1"/>');
    expect(svg).toContain('<rect x="1" y="1" width="1" height="1"/>');
    expect(svg).not.toContain('<rect x="0" y="1"');
    expect(footprintMaskDataUrl(lShape)).toContain('data:image/svg+xml');
  });

  it('renders one masked illustration per placed item from actual occupied cells', () => {
    const markup = renderToStaticMarkup(<Board state={sixItems()} onCell={() => undefined}/>);
    expect((markup.match(/class="ab-item-board-art"/g) ?? [])).toHaveLength(6);
    expect(markup).toContain('data-item-id="fixture-laurel"');
    expect(markup).toContain('data-item-id="fixture-flask"');
    expect(markup).toContain('data-occupied-cells="[{&quot;x&quot;:0,&quot;y&quot;:0},{&quot;x&quot;:1,&quot;y&quot;:0},{&quot;x&quot;:1,&quot;y&quot;:1}]"');
    expect(markup).toContain('data-cell="0,1" data-item-id="fixture-flask"');
  });

  it('anchors the cooldown cue inside an occupied L cell and keeps it when art is missing', () => {
    const laurelCells = [{x:0,y:0},{x:1,y:0},{x:1,y:1}];
    const neighboringFlaskCell = {x:0,y:1};
    const cueCell = combatCueAnchorCell(laurelCells)!;
    expect(laurelCells).toContainEqual(cueCell);
    expect(cueCell).toEqual({x:1,y:1});
    expect(cueCell).not.toEqual(neighboringFlaskCell);

    const item = {
      instanceId:'fixture-laurel',assetId:'missing-laurel',footprint:[{x:0,y:0},{x:1,y:0},{x:1,y:1}],
      occupiedCells:laurelCells,rotation:0,
      combatCue:{state:'cooldown',progress:0.4,remainingMs:800,pulse:false,activationCount:1},
    } as const;
    const markup = renderToStaticMarkup(<ItemArtworkLayer items={[item]} boardWidth={3} boardHeight={2} artworkPath={() => undefined}/>);
    expect(markup).toContain('class="ab-item-board-art cue-only"');
    expect(markup).toContain('class="ab-item-cooldown cooldown" style="left:50%;top:100%;width:50%;height:auto;right:auto;bottom:auto;transform:translateY(-100%)"');
    expect(markup).toContain('0.8s');
    expect(markup).not.toContain('<img');

    const waitingMarkup = renderToStaticMarkup(<ItemArtworkLayer items={[{
      ...item,combatCue:{state:'resource-wait',progress:0.4,remainingMs:200,pulse:false,activationCount:0},
    }]} boardWidth={3} boardHeight={2} artworkPath={() => undefined}/>);
    expect(waitingMarkup).toContain('STA WAIT');
    expect(waitingMarkup).not.toContain('WAIT · STAMINA');
  });

  it('rotates a long illustration using R1A occupied cells and the same one-image path', () => {
    let state = place(createInventoryState(), 'rotating-kopis', 'bronze_kopis', 1, 1);
    const rotated = applyCommand(state, { type: 'Rotate', instanceId: 'rotating-kopis', rotation: 1 }, content.inventoryRegistry, content.inventoryRules);
    if (!rotated.ok) throw new Error(rotated.diagnostic);
    state = rotated.state;
    const view = renderToStaticMarkup(<Board state={state} onCell={() => undefined}/>);
    expect((view.match(/class="ab-item-board-art"/g) ?? [])).toHaveLength(1);
    expect(view).toContain('data-rotation="1"');
    expect(view).toContain('data-occupied-cells="[{&quot;x&quot;:1,&quot;y&quot;:1},{&quot;x&quot;:2,&quot;y&quot;:1}]"');
    expect(view).toContain('rotate(90deg)');
    expect(view).toContain('width:50%;height:200%');
    expect(artworkBounds([{ x: 0, y: 0 }, { x: 1, y: 0 }, { x: 2, y: 0 }])).toMatchObject({ width: 3, height: 1 });
  });

  it('keeps synergy markers as a separate, non-button overlay', () => {
    let state = place(createInventoryState(), 'marker', 'zeus_conduit', 0, 0);
    const markup = renderToStaticMarkup(<Board state={state} onCell={() => undefined}/>);
    expect((markup.match(/class="play-board-marker"/g) ?? [])).toHaveLength(1);
    expect(markup).toContain('data-cell="2,1"');
  });
});
