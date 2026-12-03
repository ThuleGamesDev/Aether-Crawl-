export function isAutobattlerPreviewSearch(search: string): boolean {
  return new URLSearchParams(search).get('mode') === 'ab-preview';
}

export function isAutobattlerStudioSearch(search: string): boolean {
  return new URLSearchParams(search).get('mode') === 'ab-studio';
}
