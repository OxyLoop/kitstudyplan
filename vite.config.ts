import { createHash } from 'node:crypto'
import { readdirSync, readFileSync } from 'node:fs'
import { join } from 'node:path'
import { defineConfig } from 'vite'
import react from '@vitejs/plugin-react'
import tailwindcss from '@tailwindcss/vite'

/**
 * Content hash of public/data/*.json. The app appends it to every data request (`?v=…`), so a new
 * deployment never runs against data files still held in the browser's HTTP cache
 * (GitHub Pages serves them with max-age=600).
 */
function dataVersion(): string {
  const dir = join(__dirname, 'public/data')
  const h = createHash('sha256')
  for (const f of readdirSync(dir).filter((f) => f.endsWith('.json')).sort()) h.update(f).update(readFileSync(join(dir, f)))
  return h.digest('hex').slice(0, 12)
}

export default defineConfig({
  // relative asset paths: the build works at any URL prefix (e.g. GitHub Pages /<repo>/)
  base: './',
  define: { 'import.meta.env.VITE_DATA_VERSION': JSON.stringify(dataVersion()) },
  plugins: [react(), tailwindcss()],
})
