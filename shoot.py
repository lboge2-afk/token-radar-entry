import asyncio
from playwright.async_api import async_playwright

BASE = 'http://127.0.0.1:8902/dashboard/index.html'

async def size(path):
    import os
    return os.path.getsize(path)

async def main():
    async with async_playwright() as pw:
        b = await pw.chromium.launch()
        pg = await b.new_page(viewport={'width': 1440, 'height': 1440}, device_scale_factor=1)
        errors = []
        pg.on('pageerror', lambda e: errors.append('pageerror: ' + str(e)))
        pg.on('console', lambda m: errors.append('console-error: ' + m.text) if m.type == 'error' else None)

        # Frame 1 cover (unchanged): full page
        await pg.goto(BASE + '#cover=1')
        await pg.wait_for_timeout(1200)
        acct = await pg.evaluate("document.querySelector('.covStrip.acct')?.textContent || 'MISSING'")
        print('acct:', acct.strip()[:160])
        cov = await pg.evaluate("document.querySelector('.cov-break')?.textContent || 'MISSING'")
        print('cov-break:', cov[:160])
        await pg.screenshot(path='screenshots/1-cover.jpg', full_page=True, quality=68, type='jpeg')

        # Frame 2 detail: inline panel + board side by side (no modal, no dim)
        await pg.goto(BASE + '#p=veda')
        await pg.reload()
        await pg.wait_for_timeout(900)
        p = await pg.evaluate("(()=>{const el=document.getElementById('inline-detail'); return el? {secs: el.querySelectorAll('.detail-section').length, steps: el.querySelectorAll('.steps li').length, pos: getComputedStyle(el).position} : 'MISSING';})()")
        rows = await pg.evaluate("document.querySelectorAll('tbody tr').length")
        dlg = await pg.evaluate("[...document.querySelectorAll('dialog')].map(d=>d.open)")
        print('frame2 panel:', p, '| board rows:', rows, '| open dialogs:', dlg)
        await pg.evaluate("document.querySelector('.inline-grid').scrollIntoView()")
        await pg.wait_for_timeout(300)
        await pg.screenshot(path='screenshots/2-detail.jpg', full_page=False, quality=88, type='jpeg')

        # Frame 3 filtered: Lending (16 visible rows) + inline detail on a Lending row
        await pg.goto(BASE + '#category=Lending&p=curvance')
        await pg.reload()
        await pg.wait_for_timeout(900)
        cnt = await pg.evaluate("document.querySelector('.count')?.textContent || ''")
        rows3 = await pg.evaluate("document.querySelectorAll('tbody tr').length")
        p3 = await pg.evaluate("(()=>{const el=document.getElementById('inline-detail'); return el? {h2: el.querySelector('h2')?.textContent, secs: el.querySelectorAll('.detail-section').length} : 'MISSING';})()")
        dlg = await pg.evaluate("[...document.querySelectorAll('dialog')].map(d=>d.open)")
        print('frame3 count:', cnt.strip(), '| rows:', rows3, '| panel:', p3, '| open dialogs:', dlg)
        await pg.evaluate("document.querySelector('.inline-grid').scrollIntoView()")
        await pg.wait_for_timeout(300)
        await pg.screenshot(path='screenshots/3-filtered.jpg', full_page=False, quality=88, type='jpeg')

        for n in ['1-cover', '2-detail', '3-filtered']:
            s = await size('screenshots/%s.jpg' % n)
            print(n, s, 'in-band' if 300400 <= s <= 350000 else 'OUT OF BAND')
        print('errors:', errors if errors else 'none')
        await b.close()

asyncio.run(main())
