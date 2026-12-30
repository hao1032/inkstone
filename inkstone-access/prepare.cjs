// Run from the root of a clean Inkstone checkout. Only the build copy is edited.
// The custom domain MUST be protected by a single-user Access policy on all paths.
const fs = require('node:fs')
const path = require('node:path')
const out = '.tmp-access-build'
const file = name => path.join(out, name)
const edit = (name, before, after) => {
  const source = fs.readFileSync(file(name), 'utf8').replaceAll('\r\n', '\n')
  if (source.split(before).length !== 2) throw Error('Review upstream changes in ' + name)
  fs.writeFileSync(file(name), source.replace(before, () => after))
}

fs.mkdirSync(out)
for (const name of ['src', 'public', 'index.html', 'package.json', 'tsconfig.json',
  'tsconfig.client.json', 'tsconfig.worker.json', 'tsconfig.node.json', 'pwa.config.ts',
  'vitest.config.ts', 'vite.config.ts', 'wrangler.toml', 'wrangler.kv.toml']) {
  fs.cpSync(name, file(name), { recursive: true })
}
fs.symlinkSync(path.resolve('node_modules'), file('node_modules'), 'junction')

for (const name of ['wrangler.toml', 'wrangler.kv.toml']) {
  const main = 'main = "src/worker/index.ts"'
  edit(name, main, main + '\nworkers_dev = false\npreview_urls = false')
}

// Access enforces authentication at the edge. Header presence only catches
// accidental unauthenticated visits, it cannot secure a public origin.
const start = '    let oauthRequest: Request'
edit('src/worker/index.ts', start, `
    const url = new URL(request.url)
    if (url.protocol !== 'https:' || url.hostname.endsWith('.workers.dev') ||
        !(ctx.access || request.headers.get('Cf-Access-Jwt-Assertion')?.trim())) {
      return new Response('Cloudflare Access required', {
        status: 403, headers: { 'Cache-Control': 'no-store' },
      })
    }
` + start)

const original = '  const body: SessionInfo = { user: null, site: await buildSiteInfo(c.env), settings: null }'
edit('src/worker/routes/auth.ts', original, `  const site = await buildSiteInfo(c.env)
  if (site.initialized && c.req.method === 'GET' && c.req.header('X-Inkstone-Client') === '1') {
    const { results } = await c.env.DB.prepare(
      "SELECT id FROM users WHERE role = 'owner' LIMIT 2"
    ).all<{ id: string }>()
    if (results.length !== 1) throw ApiError.forbidden('Expected exactly one Inkstone owner')
    const owner = await loadUser(c.env, results[0].id)
    if (owner?.role !== 'owner') throw ApiError.forbidden('Inkstone owner unavailable')
    const info = await sessionInfo(c.env, owner)
    writeSessionCookie(c, await rotateSession(c, owner.id))
    return c.json(info)
  }
  const body: SessionInfo = { user: null, site, settings: null }`)

edit('src/client/store/session.ts', '      location.reload()', "      location.replace('/cdn-cgi/access/logout')")
console.log('Inkstone Access build prepared. Protect every custom domain and path with Access.')
