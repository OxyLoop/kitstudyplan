/**
 * URLs of static files in `public/` (handbook PDF, data JSON).
 *
 * Vite's BASE_URL is "/" in development and "./" in the production build (`base: './'`), so the app
 * works under any prefix, e.g. GitHub Pages at /kitstudyplan/. The path is resolved against the
 * document URL to an absolute URL. HashRouter keeps routes in the hash, so the document path is
 * always the app root and the PDF resolves to <root>/mhb-master-cds.pdf in both environments.
 */
export function resolveAsset(path: string, base: string, documentUrl?: string): string {
  const rel = `${base.endsWith('/') ? base : `${base}/`}${path.replace(/^\/+/, '')}`
  return documentUrl ? new URL(rel, documentUrl).href : rel
}

export const assetUrl = (path: string) =>
  resolveAsset(path, import.meta.env.BASE_URL, typeof document === 'undefined' ? undefined : document.baseURI)
