export function isAutobattlerPreviewSearch(search: string): boolean {
  return new URLSearchParams(search).get('mode') === 'ab-preview';
}
