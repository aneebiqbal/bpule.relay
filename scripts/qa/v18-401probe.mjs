import { chromium } from 'playwright'
const BASE='http://127.0.0.1:3219', PASSWORD='staging-password-1'
const b=await chromium.launch()
const c=await b.newContext(); const p=await c.newPage()
const t0=Date.now()
p.on('response', async r=>{ if(r.url().includes('/api/me/status')) console.log(Date.now()-t0, r.status(), r.url()) })
await p.goto(`${BASE}/login`,{waitUntil:'networkidle'})
await p.locator('#login-email').fill('owner.stg@org-a.test')
const t=p.getByRole('button',{name:/use password/i}); if(await t.count()){await t.first().click(); await p.waitForTimeout(300)}
await p.locator('#login-password').fill(PASSWORD)
await p.locator('button.auth-submit, button[type=submit]').first().click()
await p.waitForURL(u=>!u.pathname.includes('/login'),{timeout:60000}).catch(()=>{})
console.log('logged in at', Date.now()-t0)
await p.waitForTimeout(4000)
console.log('cookie?', (await c.cookies()).map(x=>x.name).join(','))
await p.goto(`${BASE}/dashboard`,{waitUntil:'networkidle'}); await p.waitForTimeout(3000)
await b.close()
