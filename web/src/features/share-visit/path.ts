/** Is this the page of a shared link (/s/<id>#<key>)? main.tsx decides with it which app to start. */
export function isShareVisitPath(pathname: string): boolean {
  return pathname.startsWith('/s/')
}
