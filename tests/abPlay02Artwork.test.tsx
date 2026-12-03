import React from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it } from 'vitest';
import { applyCommand, createInventoryState, type InventoryState, type Rotation } from '../autobattler/inventory';
import { content } from '../autobattler/run/play01';
import { Board } from '../presentation/autobattler/play/Board';
import { artworkBounds, footprintMaskDataUrl, footprintMaskSvg } from '../presentation/autobattler/ItemArtworkLayer';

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
