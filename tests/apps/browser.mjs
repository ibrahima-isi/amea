/** Real Chrome journey against the disposable HTTP runner. No npm packages. */
import {spawn} from 'node:child_process';
import {mkdtemp, mkdir, writeFile} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import path from 'node:path';
import assert from 'node:assert/strict';
import {closeChrome} from './chrome-cleanup.mjs';
const out = process.argv[2] || '/private/tmp/amea-app-browser';
const base = 'https://public.amea.test:' + (process.env.AMEA_PUBLIC_PORT || '18443');
const staff = 'https://staff.amea.test:' + (process.env.AMEA_STAFF_PORT || '19443');
const directory = await mkdtemp(path.join(tmpdir(), 'amea-chrome-'));
const chrome = process.env.CHROME_BIN || '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome';
const browser = spawn(chrome, ['--headless=new', '--disable-gpu', '--ignore-certificate-errors', '--no-proxy-server', '--host-resolver-rules=MAP *.amea.test 127.0.0.1', '--no-first-run', '--no-default-browser-check', '--remote-debugging-port=0', `--user-data-dir=${directory}`, 'about:blank'], {stdio:['ignore','ignore','pipe']});
let stderr='';
let ws;
let shutdown;
try {
    const browserUrl = await new Promise((resolve,reject) => {
        const timer = setTimeout(() => reject(Error('Chrome startup timeout')),15000);
        browser.stderr.on('data',chunk => { stderr+=chunk; const match=stderr.match(/DevTools listening on (ws:\/\/[^\s]+)/); if(match){clearTimeout(timer);resolve(match[1]);}});
        browser.on('error',reject);
    });
    ws = new WebSocket(browserUrl);
    await new Promise((resolve,reject)=>{ws.onopen=resolve;ws.onerror=reject;});
    let id=0; const pending=new Map();
    ws.onmessage=event=>{const message=JSON.parse(event.data);if(message.id){const p=pending.get(message.id);pending.delete(message.id);message.error?p.reject(Error(JSON.stringify(message.error))):p.resolve(message.result);}};
    const send=(method,params={},sessionId)=>new Promise((resolve,reject)=>{const next=++id;pending.set(next,{resolve,reject});ws.send(JSON.stringify({id:next,method,params,...(sessionId?{sessionId}:{})}));});
    shutdown = () => send('Browser.close');
    const target=await send('Target.createTarget',{url:'about:blank'});
    const {sessionId}=await send('Target.attachToTarget',{targetId:target.targetId,flatten:true});
    const cdp=(method,params={})=>send(method,params,sessionId);
    const evaluate=async expression=>{const r=await cdp('Runtime.evaluate',{expression,returnByValue:true,awaitPromise:true});if(r.exceptionDetails)throw Error(JSON.stringify(r.exceptionDetails));return r.result.value;};
    const wait=ms=>new Promise(r=>setTimeout(r,ms));
    const navigate=async url=>{await cdp('Page.navigate',{url});for(let i=0;i<100;i++){await wait(100);if(await evaluate("document.readyState === 'complete' && location.href === " + JSON.stringify(url)))return;}throw Error('page load timeout '+url);};
    const check=async (expression,label)=>{assert(await evaluate(expression),label);console.log('PASS browser:',label);};
    const screenshot = async (name, fullPage = false) => {
        const options = {format: 'png'};
        if (fullPage) {
            const {cssContentSize} = await cdp('Page.getLayoutMetrics');
            options.captureBeyondViewport = true;
            options.clip = {x: 0, y: 0, width: cssContentSize.width, height: cssContentSize.height, scale: 1};
        }
        const {data} = await cdp('Page.captureScreenshot', options);
        await writeFile(path.join(out, name + '.png'), Buffer.from(data, 'base64'));
    };
    const key = async (type, key, code, windowsVirtualKeyCode) => {
        await cdp('Input.dispatchKeyEvent', {
            type, key, code, windowsVirtualKeyCode,
            ...(type === 'keyDown' && key === 'Enter' ? {text: '\r'} : {}),
        });
    };
    const viewport = width => cdp('Emulation.setDeviceMetricsOverride', {
        width, height: width < 768 ? 844 : 1050, deviceScaleFactor: 1, mobile: false,
    });
    const qualifyLayout = async (name, expectedColumns) => {
        for (const [index, width] of [390, 768, 1024, 1440].entries()) {
            await viewport(width);
            for (const theme of ['light', 'dark']) {
                await evaluate(`if (document.documentElement.dataset.bsTheme !== '${theme}') document.querySelector('.theme-switcher').click();`);
                const layout = `({
                    theme: document.documentElement.dataset.bsTheme,
                    viewport: [document.documentElement.scrollWidth, innerWidth],
                    body: [...document.querySelectorAll('#page-content-wrapper, .staff-auth-main, .landing-hero')].map(element => [element.scrollWidth, element.clientWidth]),
                })`;
                const fits = size => size.theme === theme && size.viewport[1] === width
                    && [size.viewport, ...size.body].every(([scrollWidth, clientWidth]) => scrollWidth <= clientWidth);
                let size = await evaluate(layout);
                // Chart.js resizes its canvases asynchronously after the viewport or theme changes.
                for (let attempt = 0; attempt < 30 && !fits(size); attempt++) {
                    await wait(100);
                    size = await evaluate(layout);
                }
                const label = name + ' fits ' + width + ' in ' + theme;
                assert(fits(size), label + ' ' + JSON.stringify(size));
                console.log('PASS browser:', label);
                if (expectedColumns) {
                    await check(`getComputedStyle(document.querySelector('.dashboard-metrics')).gridTemplateColumns.split(' ').length === ${expectedColumns[index]}
                        && getComputedStyle(document.querySelector('.dashboard-charts')).gridTemplateColumns.split(' ').length === ${width >= 1024 ? 2 : 1}`, 'dashboard grid at ' + width);
                    await check(`(() => {
                        const header = document.querySelector('.staff-topbar');
                        const minimum = parseFloat(getComputedStyle(header).minHeight);
                        return document.querySelector('#sidebar-wrapper').getBoundingClientRect().width === ${width < 768 ? 288 : 256}
                            && header.getBoundingClientRect().height >= minimum && minimum >= 44;
                    })()`, 'staff navigation dimensions at ' + width);
                }
                if (width === 390 || width === 1440) await screenshot(name + '-' + width + '-' + theme, name === 'staff-login');
            }
        }
        await evaluate("if (document.documentElement.dataset.bsTheme === 'dark') document.querySelector('.theme-switcher').click()");
    };

    await mkdir(out,{recursive:true});
    await cdp('Page.enable');
    await cdp('Network.enable');
    await cdp('Emulation.setDeviceMetricsOverride',{width:1440,height:1100,deviceScaleFactor:1,mobile:false});
    await navigate(base+'/register.php');
    await check("!!document.querySelector('#registrationForm')", 'public HTTPS registration renders');
    const usesInter = `(async () => {
        const faces = await document.fonts.load('400 16px Inter', 'Élèves');
        return faces.length > 0 && faces.every(face => face.status === 'loaded')
            && getComputedStyle(document.body).fontFamily.startsWith('Inter');
    })()`;
    await check(usesInter, 'public registration loads and uses self-hosted Inter');
    await check("getComputedStyle(document.querySelector('.public-form-page h1.h2')).fontWeight === '800'",
        'public registration retains the primary heading weight with Bootstrap sizing');
    await check(`(() => {
        const heading = getComputedStyle(document.querySelector('.footer-grid #contact h2'));
        return Math.abs(parseFloat(heading.letterSpacing) / parseFloat(heading.fontSize) + .025) < .001;
    })()`, 'public Contact heading uses the shared tightened tracking');
    await navigate(staff+'/login.php');
    await check("!!document.querySelector('[name=username]')", 'staff HTTPS login renders');
    await check("!!document.querySelector('.landing-laptop[aria-hidden=true]') && getComputedStyle(document.body).fontFamily.startsWith('Manrope')", 'staff sign-in retains the staging illustration and typography');
    await qualifyLayout('staff-login');
    await viewport(390);
    await check(`['username', 'password'].every(id => {
        const input = document.getElementById(id);
        return input.getBoundingClientRect().height >= 44 && parseFloat(getComputedStyle(input).fontSize) >= 16;
    })`, 'mobile staff login fields have comfortable touch targets and readable text');
    await viewport(1440);
    await check(`(() => {
        const menu = [...document.querySelectorAll('.landing-header nav a')].map(a => a.href);
        const footer = [...document.querySelectorAll('.landing-links a')].map(a => a.href);
        return JSON.stringify(menu) === JSON.stringify([${JSON.stringify(base + '/')}])
            && JSON.stringify(footer) === JSON.stringify([${JSON.stringify(base + '/register.php')}, ${JSON.stringify(base + '/')}]);
    })()`, 'login keeps the existing menu and footer destinations');
    for (const [area, width] of [['header', 1440], ['intro', 390]]) {
        await viewport(width);
        await evaluate(`document.querySelector('.landing-${area} a[href="#username"]').focus()`);
        await key('keyDown', 'Enter', 'Enter', 13);
        await key('keyUp', 'Enter', 'Enter', 13);
        await check("document.activeElement.id === 'username'", area + ' sign-in shortcut focuses the username input');
        await evaluate("document.activeElement.blur(); history.replaceState(null, '', '/login.php'); window.scrollTo(0, 0)");
    }
    await viewport(1440);
    await check("document.querySelector('#username').autocomplete === 'username' && document.querySelector('#password').autocomplete === 'current-password'", 'login exposes password manager metadata');
    const {cookies}=await cdp('Network.getAllCookies');
    const publicCookie=cookies.find(c=>c.name==='AMEA_PUBLIC');
    const staffCookie=cookies.find(c=>c.name==='AMEA_STAFF');
    assert(publicCookie?.secure && publicCookie.httpOnly && publicCookie.sameSite==='Strict' && publicCookie.domain==='public.amea.test');
    assert(staffCookie?.secure && staffCookie.httpOnly && staffCookie.sameSite==='Strict' && staffCookie.domain==='staff.amea.test');
    console.log('PASS browser: distinct Secure host-only cookies established by actual TLS browser');
    await check("!document.cookie.includes('AMEA_')", 'session cookies inaccessible to JavaScript');
    const sent=await evaluate("fetch('/login.php').then(r=>r.text()).then(t=>t.includes('Connexion Administration'))");
    assert(sent);console.log('PASS browser: public session does not authenticate staff');
    await evaluate("document.querySelector('[name=username]').value='expired';document.querySelector('[name=password]').value='Fixture-password-123!';document.querySelector('form').submit()");
    const dashboardReady = "location.pathname === '/dashboard.php' && document.readyState === 'complete'";
    for (let attempt = 0; attempt < 100 && !await evaluate(dashboardReady); attempt++) {
        await wait(100);
    }
    await check(dashboardReady, 'real browser staff login succeeds and dashboard scripts are ready');
    await qualifyLayout('staff-dashboard', [1, 2, 4, 4]);
    await check("[...document.querySelectorAll('[data-dashboard-chart]')].length === 3 && [...document.querySelectorAll('[data-dashboard-chart]')].every(canvas => Chart.getChart(canvas) && !canvas.parentElement.hidden)", 'all three charts render with synthetic database data');
    const palette = "Chart.getChart(document.querySelector('[data-dashboard-chart=schools]')).data.datasets[0].backgroundColor[0]";
    const lightColor = await evaluate(palette);
    await evaluate("document.querySelector('.theme-switcher').click()");
    await check(`${palette} !== ${JSON.stringify(lightColor)}`, 'live theme switch updates chart palette');
    await evaluate("document.querySelector('.theme-switcher').click()");
    await viewport(390);
    await wait(75);
    await evaluate("document.querySelector('#staff-menu-toggle').focus()");
    await key('keyDown', 'Enter', 'Enter', 13);
    await key('keyUp', 'Enter', 'Enter', 13);
    await check("document.querySelector('#staff-menu-toggle').ariaExpanded === 'true' && document.querySelector('#page-content-wrapper').inert && document.activeElement.id === 'staff-menu-close' && document.activeElement.matches(':focus-visible')", 'keyboard opens mobile drawer and gives it visible focus');
    await screenshot('staff-dashboard-390-menu');
    await key('keyDown', 'Escape', 'Escape', 27);
    await key('keyUp', 'Escape', 'Escape', 27);
    await check("document.querySelector('#staff-menu-toggle').ariaExpanded === 'false' && !document.querySelector('#page-content-wrapper').inert && document.activeElement.id === 'staff-menu-toggle'", 'Escape closes mobile drawer and returns focus');
    await check(`(() => {
        const title = document.querySelector('#welcome-heading');
        const initial = title.textContent;
        title.textContent = 'Bienvenue, ' + 'NomTrèsLong'.repeat(16);
        const page = document.querySelector('#page-content-wrapper');
        const fits = page.scrollWidth <= page.clientWidth;
        title.textContent = initial;
        return fits;
    })()`, 'long staff name wraps at 390');
    const queueLink = await evaluate("document.querySelector('a[href^=\"kyc-detail.php?id=\"]').href");
    for (const route of [staff+'/trash.php', staff+'/kyc-list.php', queueLink]) {
        await navigate(route);
        await check("document.querySelector('.staff-main h1') && document.querySelector('.staff-main').scrollWidth <= document.querySelector('.staff-main').clientWidth", 'staff view fits mobile: '+new URL(route).pathname);
    }
    await screenshot('staff-kyc-detail-390-light');
    await viewport(1440);
    await navigate(staff+'/dashboard.php');
    await mkdir(out,{recursive:true});
    let shot=await cdp('Page.captureScreenshot',{format:'png'});await writeFile(path.join(out,'staff-dashboard.png'),Buffer.from(shot.data,'base64'));
    await navigate(staff+'/students.php?search=SharedMember');
    await check("document.body?.innerText.includes('SharedMember')", 'browser member listing displays shared dossier');
    const memberLink=await evaluate("document.querySelector('a[href*=\"student-details.php?id=\"]').getAttribute('href')");
    await navigate(staff+'/'+memberLink);
    await check("document.body?.innerText.includes('StaffEdited')", 'browser opens corrected and edited member detail');
    shot=await cdp('Page.captureScreenshot',{format:'png'});await writeFile(path.join(out,'staff-member-detail.png'),Buffer.from(shot.data,'base64'));
    const editLink = await evaluate("document.querySelector('a[href^=\"edit-student.php?id=\"]').href");
    await navigate(editLink);
    await check("!!document.querySelector('.staff-main form')", 'member edit renders its form in the shared staff layout');
    await navigate(base+'/register.php');
    await check("!!document.querySelector('#registrationForm')", 'authenticated staff browser retains independent public journey');
    await check("!document.body?.innerText.includes('Tableau de bord')", 'staff state does not replace public registration');
    shot=await cdp('Page.captureScreenshot',{format:'png'});await writeFile(path.join(out,'public-registration-isolated.png'),Buffer.from(shot.data,'base64'));
    // Internal staff login returns remain; old public staff URLs fail locally.
    await cdp('Page.navigate',{url:staff+'/logout.php'});
    for(let i=0;i<100;i++){await wait(100);if(await evaluate("location.pathname === '/login.php' && !!document.querySelector('[name=username]')"))break;}
    await navigate(staff+'/login.php?return_to='+encodeURIComponent('/students.php?search=Legacy'));
    await evaluate("document.querySelector('[name=username]').value='expired';document.querySelector('[name=password]').value='Fixture-password-123!';document.querySelector('form').submit()");
    for(let i=0;i<100;i++){await wait(100);if(await evaluate("location.pathname === '/students.php' && document.body?.innerText.includes('Legacy')"))break;}
    await check("location.pathname === '/students.php' && new URL(location.href).searchParams.get('search') === 'Legacy'", 'browser login returns to vetted member listing');
    shot=await cdp('Page.captureScreenshot',{format:'png'});await writeFile(path.join(out,'staff-login-return.png'),Buffer.from(shot.data,'base64'));
    await navigate(base+'/');
    await evaluate("(() => {const form=document.createElement('form');form.method='POST';form.action='/students.php';document.body.append(form);form.submit();})()");
    for(let i=0;i<100;i++){await wait(100);if(await evaluate("document.body?.innerText.includes('Page introuvable.')"))break;}
    await check("location.origin === " + JSON.stringify(base) + " && document.body?.innerText.includes('Page introuvable.')", 'browser old staff submission stays on public and is rejected');
    await check("!document.querySelector('a')", 'public rejection offers no staff recovery link');
    shot=await cdp('Page.captureScreenshot',{format:'png'});await writeFile(path.join(out,'public-staff-route-denied.png'),Buffer.from(shot.data,'base64'));

} finally {
    await closeChrome(browser, directory, ws, shutdown);
}
