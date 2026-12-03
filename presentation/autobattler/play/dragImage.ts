/** Replace the browser's source-image ghost with a transparent hotspot; the board renders its own masked polyomino preview. */
export function setTransparentDragImage(dataTransfer: DataTransfer): void {
  const image = document.createElement('span');
  image.setAttribute('aria-hidden','true');
  Object.assign(image.style,{
    position:'fixed',left:'-10000px',top:'0',width:'1px',height:'1px',
    opacity:'0',pointerEvents:'none',
  });
  document.body.append(image);
  dataTransfer.setDragImage(image,0,0);
  window.setTimeout(()=>image.remove(),1_000);
}
