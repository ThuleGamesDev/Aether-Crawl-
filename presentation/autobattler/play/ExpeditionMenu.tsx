import { useState, type CSSProperties } from 'react';
import { resolveAssetUrl } from '../../../services/assetUrl';
import './expedition-menu.css';
import './expedition-ui-art.css';

const menuArt = (name: string) => resolveAssetUrl(`assets/maze/menu/${name}`);

export default function ExpeditionMenu({onStart}:{onStart:()=>void}){
  const [help,setHelp]=useState(false);
  return (
    <main className="expedition-menu" style={{'--expedition-frame': `url("${resolveAssetUrl('assets/maze/ui/bronze-plaque.png')}")`} as CSSProperties} aria-labelledby="maze-menu-title">
      <picture aria-hidden="true" className="expedition-menu-scene">
        <source srcSet={menuArt('knossos-main-menu.webp')} type="image/webp"/>
        <img src={menuArt('knossos-main-menu.png')} alt="" draggable={false} fetchPriority="high"/>
      </picture>
      <section className="expedition-menu-content">
        <p className="expedition-menu-kicker">KNOSSOS · BENEATH THE PALACE</p>
        <h1 id="maze-menu-title">Maze of the <span>Minotaur</span></h1>
        <p className="expedition-menu-lead">Pack your gear. Choose your path. Let your build fight.</p>
        <div className="expedition-menu-actions">
          <button type="button" className="expedition-menu-start" onClick={onStart}>
            <img src={menuArt('maze-gate.png')} alt="" draggable={false}/>
            <span>New Expedition</span>
          </button>
          <button type="button" className="expedition-menu-help" aria-controls="expedition-menu-guide" aria-expanded={help} onClick={()=>setHelp(prev=>!prev)}>
            <img src={menuArt('maze-map.png')} alt="" draggable={false}/>
            <span>How to play</span>
          </button>
        </div>
        <div id="expedition-menu-guide" className="expedition-menu-guide" hidden={!help}>
          <img src={menuArt('ariadne-thread.png')} alt="" draggable={false}/>
          <p>Choose a hero and pack your items. Move tile by tile, pick a route, and let your items battle automatically. Ariadne’s Thread gives you five chances.</p>
        </div>
      </section>
    </main>
  );
}
