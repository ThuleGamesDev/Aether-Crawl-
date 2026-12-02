/** Resolve a canonical /assets/... public path against Vite's configured base. */
export function resolveAssetUrl(path: string, baseUrl: string = import.meta.env.BASE_URL): string {
  if (/^(?:[a-z][a-z\d+.-]*:|\/\/)/i.test(path)) return path;

  const relativePath = path.replace(/^\/+/, '');
  const normalizedBase = (baseUrl || '/').endsWith('/') ? (baseUrl || '/') : `${baseUrl}/`;
  return normalizedBase + relativePath;
}
