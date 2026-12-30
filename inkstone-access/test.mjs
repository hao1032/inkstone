// Exercise the compiled Worker with local D1 only. The Cloudflare edge is simulated.
import assert from 'node:assert/strict'
import { readFileSync, readdirSync } from 'node:fs'
import { resolve } from 'node:path'
import { Miniflare } from 'miniflare'

const dir = resolve('.tmp-access-build/dist/inkstone')
const assets = resolve(dir, '../client/assets')
assert.ok(readdirSync(assets).some(name => name.endsWith('.js') &&
  readFileSync(resolve(assets, name), 'utf8').includes('/cdn-cgi/access/logout')))
const cfg = JSON.parse(readFileSync(resolve(dir, 'wrangler.json'), 'utf8'))
assert.equal(cfg.workers_dev, false)
assert.equal(cfg.preview_urls, false)
assert.ok(cfg.assets.run_worker_first.includes('/api/*'))
const mf = new Miniflare({
  modules: true, scriptPath: resolve(dir, cfg.main),
  compatibilityDate: cfg.compatibility_date, compatibilityFlags: cfg.compatibility_flags,
  d1Databases: ['DB'], kvNamespaces: ['OAUTH_KV'], bindings: cfg.vars,
  durableObjects: {
    SYNC_HUB: { className: 'SyncHub', useSQLite: true },
    CREDENTIAL_VAULT: { className: 'CredentialVault', useSQLite: true },
  },
  outboundService() { throw Error('Unexpected network request') },
})
try {
  const db = await mf.getD1Database('DB')
  const site = 'https://notes.example.com'
  const session = '/api/auth/session'
  const request = async (path, status, { origin = site, access = true, client = true, cookie, body, method } = {}) => {
    const res = await mf.dispatchFetch(origin + path, {
      method: method || (body ? 'POST' : 'GET'),
      headers: {
        ...(client && { 'X-Inkstone-Client': '1' }),
        ...(access && { 'Cf-Access-Jwt-Assertion': 'mock-edge' }),
        ...(cookie && { cookie }),
        ...(body && { 'Content-Type': 'application/json' }),
      },
      body: body && JSON.stringify(body),
    })
    if (res.status !== status) assert.fail(path + ' returned ' + res.status + ': ' + (await res.text()).slice(0, 250))
    return res
  }
  const count = async () => (await db.prepare('SELECT count(*) AS n FROM sessions').first()).n
  const getCookie = res => {
    const line = res.headers.getSetCookie().find(h => /^__Host-inkstone_session=[a-f0-9]{64};/.test(h))
    assert.ok(line?.includes('HttpOnly') && line.includes('Secure'))
    return line.split(';')[0]
  }
  const body = { username: 'first-owner', password: crypto.randomUUID() }
  await request(session, 403, { access: false })
  await request('/api/auth/register', 403, { access: false, body })
  await request(session, 403, { origin: 'https://preview.test.workers.dev' })
  await request(session, 403, { origin: 'http://notes.example.com' })
  const initial = await (await request(session, 200)).json()
  assert.equal(initial.site.initialized, false)
  assert.equal(initial.user, null)
  assert.equal(await count(), 0)
  const registration = await request('/api/auth/register', 201, { body })
  const owner = (await registration.json()).user
  assert.equal(owner.role, 'owner')
  const cookie = getCookie(registration)
  assert.equal((await (await request(session, 200, { cookie })).json()).user.id, owner.id)
  await request(session, 403, { access: false, cookie })
  await request('/api/notes', 403, { access: false, cookie })
  assert.equal(await count(), 1)
  await request('/api/auth/logout', 200, { cookie, method: 'POST' })
  await request(session, 200, { method: 'HEAD' })
  await request(session, 200, { client: false })
  await request('/api/notes', 401)
  assert.equal(await count(), 0)
  const signedIn = await request(session, 200, { cookie })
  const newCookie = getCookie(signedIn)
  assert.notEqual(cookie, newCookie)
  assert.equal((await signedIn.json()).user.id, owner.id)
  assert.equal(await count(), 1)
  await request('/api/notes', 200, { cookie: newCookie })
  await db.prepare("UPDATE users SET role = 'member'").run()
  await request(session, 403)
  assert.equal((await (await request(session, 200, { cookie: newCookie })).json()).user.role, 'member')
  await db.prepare("UPDATE users SET role = 'owner'").run()
  await db.prepare("INSERT INTO users(id,username,password_hash,login,role,created_at,last_seen_at) VALUES('two','second','unused','second','owner',0,0)").run()
  await request(session, 403)
  assert.equal(await count(), 1)
  console.log('PASS: alternate hosts, missing edge marker, registration, reuse, logout, automatic login, owner ambiguity')
} finally {
  await mf.dispose()
}
