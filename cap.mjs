import { chromium } from 'playwright'
const BASE='http://127.0.0.1:3000'
const browser=await chromium.launch()
async function shoot(name, path){
  const ctx=await browser.newContext({viewport:{width:1440,height:900}})
  const page=await ctx.newPage(); const errs=[]; page.on('pageerror',e=>errs.push(String(e).slice(0,140)))
  await page.goto(BASE+'/login',{waitUntil:'networkidle'}); await page.waitForTimeout(600)
  await page.locator('#login-email').fill('aneeb@scout.dev'); await page.waitForTimeout(250)
  const t=page.getByRole('button',{name:'Use password instead'}); if(await t.count()){await t.first().click(); await page.locator('#login-password').waitFor()}
  await page.locator('#login-password').fill('scout-dev-password'); await page.locator('button.auth-submit').click()
  await page.waitForURL(u=>!u.pathname.includes('/login'),{timeout:60000})
  await page.goto(BASE+path,{waitUntil:'domcontentloaded'}); await page.waitForTimeout(4000)
  await page.screenshot({path:`artifacts/ultra-p0/${name}.png`})
  console.log(name,'h',await page.evaluate(()=>document.body.scrollHeight),'ovf',await page.evaluate(()=>document.documentElement.scrollWidth-document.documentElement.clientWidth),'errs',JSON.stringify([...new Set(errs)]))
  await ctx.close()
}
await shoot('perf-before','/performance')
await shoot('quality-before','/team/quality')
await browser.close()
