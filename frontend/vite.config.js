import { defineConfig } from 'vite'
import react from '@vitejs/plugin-react'
import tailwindcss from '@tailwindcss/vite'
import { execSync } from 'child_process'

// Build identity: bake the exact commit into deployed HTML so production
// freshness is verifiable with one curl instead of invisible. Dirty local
// builds are marked instead of masquerading as exact commits.
function buildCommit() {
  try {
    const sha = execSync('git rev-parse --short=10 HEAD', { stdio: ['ignore', 'pipe', 'ignore'] }).toString().trim()
    const porcelain = execSync('git status --porcelain', { stdio: ['ignore', 'pipe', 'ignore'] }).toString()
    const dirty = porcelain.split('\n').filter(line => line.trim() && !/vite\.config\.[cm]?[jt]s\.timestamp-/.test(line)).join('\n').trim()
    return dirty ? `${sha}-dirty` : sha
  } catch {
    return 'unknown'
  }
}
const commit = buildCommit()

export default defineConfig({
  plugins: [react(), tailwindcss(), {
    name: 'build-identity-meta',
    apply: 'build',
    transformIndexHtml() {
      return [
        { tag: 'meta', attrs: { name: 'build-commit', content: commit }, injectTo: 'head-prepend' },
        // Static hosts can't set response headers; CSP travels inside the HTML.
        // script-src 'self' kills inline/event-handler injection. API calls are
        // same-origin relative (/api, /ws), so connect-src 'self' suffices.
        {
          tag: 'meta',
          attrs: {
            'http-equiv': 'Content-Security-Policy',
            content: "default-src 'self'; script-src 'self'; style-src 'self' 'unsafe-inline'; img-src 'self' data: https:; font-src 'self' data:; connect-src 'self'; worker-src 'self' blob:; object-src 'none'; base-uri 'self'; form-action 'self'; manifest-src 'self'",
          },
          injectTo: 'head-prepend',
        },
      ]
    }
  }],
  server: {
    port: 5173,
    proxy: {
      '/api': 'http://localhost:8080',
      '/ws': { target: 'ws://localhost:8080', ws: true }
    }
  }
})
