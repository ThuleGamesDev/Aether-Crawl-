import React, { useMemo, useState } from 'react';
import { createRoot } from 'react-dom/client';
import { applyCommand, createInventoryState, type InventoryState, type Rotation } from '../../autobattler/inventory';
import { content } from '../../autobattler/run/play01';
import { Board } from '../../presentation/autobattler/play/Board';
import '../../presentation/autobattler/play/play.css';
import './ab-play02-art.css';

function place(state: InventoryState, instanceId: string, definitionId: string, x: number, y: number): InventoryState {
  const result = applyCommand(state, {
    type: 'Place', instance: { instanceId, definitionId, tier: 1 }, anchor: { x, y }, rotation: 0,
  }, content.inventoryRegistry, content.inventoryRules);
  if (!result.ok) throw new Error(`Fixture placement ${instanceId}: ${result.code} ${result.diagnostic}`);
  return result.state;
}

function allSixItems(): InventoryState {
  let state = createInventoryState();
  // The Flask occupies the Laurel's real concavity at (0, 1), not an expanded collision cell.
  state = place(state, 'fixture-laurel', 'purifying_laurel', 0, 0);
  state = place(state, 'fixture-flask', 'ambrosia_flask', 0, 1);
  state = place(state, 'fixture-kopis', 'bronze_kopis', 2, 0);
  state = place(state, 'fixture-xiphos', 'bronze_xiphos', 3, 0);
  state = place(state, 'fixture-fang', 'venom_fang', 4, 0);
  state = place(state, 'fixture-aspis', 'bronze_aspis', 4, 2);
  return state;
}

function rotationBoard(): InventoryState {
  let state = createInventoryState();
  state = place(state, 'spin-xiphos', 'bronze_xiphos', 0, 0);
  state = place(state, 'spin-aspis', 'bronze_aspis', 4, 1);
  return state;
}

function ArtFixture() {
  const sixItems = useMemo(allSixItems, []);
  const [rotating, setRotating] = useState(rotationBoard);
  const [rotation, setRotation] = useState<Rotation>(0);
  const [selected, setSelected] = useState('');
  const rotate = () => {
    const next = ((rotation + 1) % 4) as Rotation;
    const xiphos = applyCommand(rotating, { type: 'Rotate', instanceId: 'spin-xiphos', rotation: next }, content.inventoryRegistry, content.inventoryRules);
    if (!xiphos.ok) throw new Error(`Xiphos rotation ${next}: ${xiphos.code}`);
    const aspis = applyCommand(xiphos.state, { type: 'Rotate', instanceId: 'spin-aspis', rotation: next }, content.inventoryRegistry, content.inventoryRules);
    if (!aspis.ok) throw new Error(`Aspis rotation ${next}: ${aspis.code}`);
    setRotating(aspis.state);
    setRotation(next);
  };

  return <main className="ab-play02-fixture">
    <header><small>ISOLATED BROWSER FIXTURE</small><h1>Polyomino item art</h1></header>
    <div className="ab-play02-fixture-boards">
      <section aria-label="Six-item footprint fixture">
        <h2>Six canonical zero-rotation footprints</h2>
        <p>Purifying Laurel’s lower-left opening contains Ambrosia Flask.</p>
        <div className="ab-play02-fixture-board"><Board state={sixItems} selected={selected} onCell={(_cell, id) => setSelected(id ?? '')}/></div>
      </section>
      <section aria-label="Rotation fixture">
        <h2>Rotation test · {rotation * 90}°</h2>
        <p>Rotates a 1×3 Xiphos and a 2×2 Aspis through the R1A command API.</p>
        <div className="ab-play02-fixture-board"><Board state={rotating} selected={selected} onCell={(_cell, id) => setSelected(id ?? '')}/></div>
        <button type="button" onClick={rotate}>Rotate Xiphos and Aspis</button>
      </section>
    </div>
    <p role="status">{selected ? `Selected ${selected}.` : 'Board cell controls remain available.'}</p>
  </main>;
}

createRoot(document.getElementById('root')!).render(<ArtFixture/>);
