#!/usr/bin/env node
// Screenshots every block on a set of pages at several widths and writes a page to compare them.
// Usage: node blockshots.mjs config.json    (Node 22+, Chrome or Edge, no npm packages)
import { spawn, execFileSync } from 'node:child_process';
import { writeFileSync, readFileSync, mkdirSync, existsSync, mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { resolve, dirname, join } from 'node:path';
import { pathToFileURL, fileURLToPath } from 'node:url';

const die = m => { console.error(m); process.exit(1); };
const configPath = process.argv[2] || die('Usage: node blockshots.mjs config.json');
const config = JSON.parse(readFileSync(configPath, 'utf8'));
const out = resolve(dirname(configPath), config.out || '.');
const widths = config.widths || [1920, 1400, 1024, 768, 480, 320];
const MARK = '<meta name="generator" content="blockshots">';

const indexPath = join(out, 'index.html');
if (existsSync(indexPath) && !readFileSync(indexPath, 'utf8').includes(MARK)) die(`${indexPath} exists and was not made by this tool. Choose another "out" folder.`);
mkdirSync(join(out, 'shots'), { recursive: true });
mkdirSync(join(out, 'sheets'), { recursive: true });

const BROWSER = config.browser || process.env.BROWSER_PATH || [
  'C:/Program Files/Google/Chrome/Application/chrome.exe',
  'C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe',
  'C:/Program Files/Microsoft/Edge/Application/msedge.exe',
  '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome',
  '/Applications/Microsoft Edge.app/Contents/MacOS/Microsoft Edge',
  '/usr/bin/google-chrome', '/usr/bin/chromium', '/usr/bin/chromium-browser', '/usr/bin/microsoft-edge',
].find(existsSync) || die('No Chrome or Edge found. Set "browser" in the config.');

// WordPress: render the chosen pages (private ones too) to static copies first.
let pages = config.pages || [];
let openAt = pathToFileURL(indexPath).href;
if (config.wordpress) {
  const { root, ids, php = ['php'] } = config.wordpress;
  const script = join(dirname(fileURLToPath(import.meta.url)), 'wp-render.php');
  const stdout = execFileSync(php[0], [...php.slice(1), script, resolve(dirname(configPath), root), out, ...ids.map(String)], { encoding: 'utf8' });
  const line = stdout.split('\n').find(l => l.startsWith('BLOCKSHOTS ')) || die('The WordPress render failed:\n' + stdout);
  const rendered = JSON.parse(line.slice(11));
  pages = [...rendered.pages, ...pages];
  openAt = rendered.base;
}
if (!pages.length) die('Nothing to do: list "pages" or "wordpress.ids" in the config.');

const sleep = ms => new Promise(r => setTimeout(r, ms));

// A headless browser driven over the DevTools protocol. Port 0 lets the browser pick a free one.
async function openBrowser() {
  const profile = mkdtempSync(join(tmpdir(), 'blockshots-'));
  const child = spawn(BROWSER, ['--headless=new', '--disable-gpu', '--hide-scrollbars', '--no-first-run', '--remote-debugging-port=0', `--user-data-dir=${profile}`, 'about:blank'], { stdio: 'ignore' });
  let tab;
  for (let t = 0; t < 80 && !tab; t++) {
    await sleep(250);
    try {
      const port = readFileSync(join(profile, 'DevToolsActivePort'), 'utf8').split('\n')[0];
      tab = (await (await fetch(`http://127.0.0.1:${port}/json`)).json()).find(x => x.type === 'page' && !/^(edge|chrome):/.test(x.url));
    } catch {}
  }
  if (!tab) { child.kill(); throw new Error('the browser did not start'); }
  const ws = new WebSocket(tab.webSocketDebuggerUrl);
  await new Promise(r => ws.onopen = r);
  const waiting = new Map(), events = new Map();
  let id = 0;
  ws.onmessage = m => {
    const d = JSON.parse(m.data);
    if (d.id) waiting.get(d.id)?.(d);
    else events.get(d.method)?.();
  };
  // A stuck call must not stall the whole run.
  const send = (method, params = {}) => new Promise((done, fail) => {
    const n = ++id;
    const timer = setTimeout(() => fail(new Error('no answer to ' + method)), 45000);
    waiting.set(n, d => { clearTimeout(timer); waiting.delete(n); d.error ? fail(new Error(d.error.message)) : done(d.result); });
    ws.send(JSON.stringify({ id: n, method, params }));
  });
  const js = async expression => {
    const d = await send('Runtime.evaluate', { expression, returnByValue: true, awaitPromise: true });
    if (d.exceptionDetails) throw new Error(d.exceptionDetails.exception?.description || 'script error');
    return d.result.value;
  };
  const go = async url => {
    const loaded = new Promise(r => events.set('Page.loadEventFired', r));
    const nav = await send('Page.navigate', { url });
    if (nav.errorText) throw new Error(`${url}: ${nav.errorText}`);
    await Promise.race([loaded, sleep(30000)]);
  };
  const close = async () => {
    child.kill();
    await sleep(500);
    try { rmSync(profile, { recursive: true, force: true }); } catch {}
  };
  await send('Page.enable');
  return { send, js, go, close };
}

// Runs inside the page: settle it, find the blocks, measure them and look for things sticking out.
async function measure({ selector, labelBlock }) {
  const wait = ms => new Promise(r => setTimeout(r, ms));
  document.querySelectorAll('img[loading=lazy]').forEach(i => i.loading = 'eager');
  document.documentElement.style.scrollBehavior = 'auto';
  for (let y = 0; y < document.body.scrollHeight; y += innerHeight) { scrollTo(0, y); await wait(40); }
  scrollTo(0, 0);
  await document.fonts.ready;
  await Promise.race([Promise.all([...document.images].map(i => i.decode().catch(() => 0))), wait(8000)]);
  await wait(2500);
  document.querySelectorAll('body *').forEach(e => { if (getComputedStyle(e).position === 'fixed') e.style.setProperty('visibility', 'hidden', 'important'); });

  const blockClass = /(?:^|\s)(?:wp-)?block-([a-z0-9-]+)/;
  const outermost = list => list.filter(e => !list.some(o => o !== e && o.contains(e)));
  const find = s => outermost([...document.querySelectorAll(s)]);
  let found = [];
  if (selector) found = find(selector);
  else {
    const tries = [
      () => find('[data-qa]'),
      () => outermost([...document.querySelectorAll('[class*="block-"]')].filter(e => blockClass.test(e.getAttribute('class')))),
      () => find('main > *'),
      () => find('body > *:not(script):not(style):not(link)'),
    ];
    for (const t of tries) { found = t(); if (found.length) break; }
  }

  const W = document.documentElement.clientWidth;
  const first = e => (e.getAttribute('class') || '').trim().split(/\s+/)[0];
  const blockName = e => e.dataset.qa || (e.getAttribute('class') || '').match(blockClass)?.[1] || first(e) || e.tagName.toLowerCase();
  const tagName = e => e.tagName.toLowerCase() + (first(e) ? '.' + first(e) : '');
  const clipped = (el, top) => { for (let p = el.parentElement; p && p !== top.parentElement; p = p.parentElement) { if (getComputedStyle(p).overflowX !== 'visible') return true; } return false; };

  let note = '';
  const blocks = [];
  found.forEach((el, n) => {
    if (labelBlock && blockName(el) === labelBlock) { note = (el.querySelector('h1,h2,h3,h4,strong,b')?.textContent || '').trim(); return; }
    const r = el.getBoundingClientRect();
    const issues = new Set();
    [el, ...el.querySelectorAll('*')].forEach(c => {
      const b = c.getBoundingClientRect(), s = getComputedStyle(c);
      if (!b.width || !b.height || c.closest('.sr, .sr-only, .screen-reader-text, svg, [hidden]') || s.visibility === 'hidden') return;
      if ((b.right > W + 1 || b.left < -1) && !clipped(c, el)) issues.add('sticks out of the screen: ' + tagName(c));
      if (c.scrollWidth > c.clientWidth + 2 && c.clientWidth > 0 && s.overflowX === 'visible' && [...c.childNodes].some(t => t.nodeType === 3 && t.textContent.trim())) issues.add('text wider than its box: ' + tagName(c) + ' "' + c.textContent.trim().slice(0, 30) + '"');
      if (c.tagName === 'IMG' && c.complete && !c.naturalWidth) issues.add('picture missing: ' + (c.getAttribute('src') || '').split('/').pop());
    });
    const heading = (el.querySelector('h1,h2,h3')?.textContent || '').trim().slice(0, 80);
    blocks.push({ n, block: blockName(el), note: note || heading, top: Math.floor(r.top + scrollY), height: Math.ceil(r.height), issues: [...issues].slice(0, 6) });
  });
  return { blocks, pageOverflow: document.documentElement.scrollWidth - W };
}

const viewportHeight = w => w >= 1920 ? 1080 : w >= 1200 ? 850 : w >= 900 ? 768 : w >= 700 ? 1024 : w >= 420 ? 850 : 640;

async function shootWidth(w) {
  const result = { items: {}, pageIssues: [] };
  const setUp = async () => {
    const b = await openBrowser();
    if (config.block) { await b.send('Network.enable'); await b.send('Network.setBlockedURLs', { urls: config.block }); }
    await b.send('Emulation.setEmulatedMedia', { features: [{ name: 'prefers-reduced-motion', value: 'reduce' }] });
    await b.send('Emulation.setDeviceMetricsOverride', { width: w, height: viewportHeight(w), deviceScaleFactor: 1, mobile: w <= 768 });
    await b.send('Emulation.setTouchEmulationEnabled', { enabled: w <= 768 });
    return b;
  };
  let browser = await setUp();
  for (const [p, page] of pages.entries()) {
    const title = page.name || page.url;
    for (let attempt = 1; ; attempt++) {
      try {
        await browser.go(page.url);
        const m = await browser.js(`(${measure})(${JSON.stringify({ selector: page.selector || config.selector, labelBlock: config.labelBlock })})`);
        if (m.pageOverflow > 0) result.pageIssues.push(`${title} at ${w}px scrolls sideways by ${m.pageOverflow}px`);
        for (const b of m.blocks) {
          const key = `${p}-${b.n}`;
          const item = result.items[key] = { key, block: b.block, note: b.note, page: title, shot: { file: '', h: 0, issues: ['block is not visible'] } };
          if (b.height < 2) continue;
          const shot = await browser.send('Page.captureScreenshot', { format: 'jpeg', quality: 70, captureBeyondViewport: true, clip: { x: 0, y: b.top, width: w, height: Math.min(b.height, 12000), scale: 1 } });
          const file = `shots/${key}-${w}.jpg`;
          writeFileSync(join(out, file), Buffer.from(shot.data, 'base64'));
          item.shot = { file, h: b.height, issues: b.issues };
        }
        console.log(`${w}px  ${title}: ${m.blocks.length} blocks`);
        break;
      } catch (e) {
        console.log(`${w}px  ${title}: ${e.message}`);
        await browser.close();
        browser = await setUp();
        if (attempt === 3) { result.pageIssues.push(`${title} at ${w}px could not be photographed`); break; }
      }
    }
  }
  await browser.close();
  return result;
}

const results = await Promise.all(widths.map(shootWidth));
const items = {}, pageIssues = [];
results.forEach((r, i) => {
  pageIssues.push(...new Set(r.pageIssues));
  for (const [key, { shot, ...rest }] of Object.entries(r.items)) (items[key] ??= { ...rest, shots: {} }).shots[widths[i]] = shot;
});
const list = Object.values(items).sort((a, b) => a.block.localeCompare(b.block));
if (!list.length) die('No blocks found. Set "selector" in the config.\n' + pageIssues.join('\n'));
writeFileSync(join(out, 'manifest.json'), JSON.stringify({ widths, pageIssues, list }));

const esc = s => String(s).replace(/[&<>"]/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]));
const title = s => s.charAt(0).toUpperCase() + s.slice(1).replace(/-/g, ' ');
const names = [...new Set(list.map(i => i.block))];
const stamp = Date.now();
let rows = '';
for (const name of names) {
  const group = list.filter(i => i.block === name);
  rows += `<section id="${esc(name)}"><h2>${esc(title(name))} <small>${group.length} example${group.length > 1 ? 's' : ''}</small></h2>`;
  for (const i of group) {
    const flags = widths.flatMap(w => (i.shots[w]?.issues || []).map(x => `${w}px: ${x}`));
    rows += `<article class="${flags.length ? 'flagged' : ''}"><h3>${esc(i.note || title(name))} <small>${esc(i.page)}</small></h3>`
      + (flags.length ? `<ul>${flags.map(f => `<li>${esc(f)}</li>`).join('')}</ul>` : '') + '<div class="row">'
      + widths.map(w => i.shots[w]?.file ? `<figure data-w="${w}" style="--w:${w}"><figcaption>${w}px</figcaption><img loading="lazy" width="${w}" height="${i.shots[w].h}" src="${i.shots[w].file}?${stamp}" alt="${esc(title(name))} at ${w}px"></figure>` : '').join('')
      + '</div></article>';
  }
  rows += '</section>';
}
writeFileSync(indexPath, `<!doctype html><html lang="en-GB"><meta charset="utf-8">${MARK}<meta name="viewport" content="width=device-width,initial-scale=1"><meta name="robots" content="noindex"><title>${esc(config.title || 'Blocks at every width')}</title>
<style>
body{margin:0;font:15px/1.5 system-ui,sans-serif;background:#e9e9ec;color:#17171a}
header{position:sticky;top:0;z-index:2;background:#17171a;color:#fff;padding:10px 20px;display:flex;flex-wrap:wrap;gap:8px;align-items:center}
header strong{margin-right:12px}
button,select{font:inherit;padding:6px 12px;border:1px solid #555;background:#2a2a30;color:#fff;border-radius:6px;cursor:pointer}
button[aria-pressed=true]{background:#fff;color:#17171a}
main{padding:0 20px 60px}
h2{margin:40px 0 8px;scroll-margin-top:70px} h3{margin:18px 0 6px;font-size:15px} small{font-weight:400;color:#666}
section{scroll-margin-top:60px}
ul{margin:0 0 8px;color:#a3000e}
.row{display:flex;gap:12px;align-items:flex-start}
figure{margin:0;min-width:0;flex:var(--w) 1 0;max-width:calc(var(--w)*1px)}
figcaption{font-size:12px;color:#555}
img{display:block;width:100%;height:auto;background:#fff;box-shadow:0 1px 6px #0002;cursor:zoom-in}
body.one figure{display:none;flex:0 1 auto}
body.one figure.on{display:block;width:calc(var(--w)*1px);max-width:100%}
body.only article:not(.flagged){display:none}
dialog{padding:0;border:0;max-width:96vw;max-height:94vh;overflow:auto}
dialog img{width:auto;max-width:none;cursor:zoom-out}
</style>
<header><strong>${esc(config.title || 'Blocks at every width')}</strong>
<button data-v="all" aria-pressed="true">Side by side</button>${widths.map(w => `<button data-v="${w}" aria-pressed="false">${w}</button>`).join('')}
<select aria-label="Jump to a block"><option value="">Jump to block…</option>${names.map(n => `<option value="${esc(n)}">${esc(title(n))}</option>`).join('')}</select>
<button id="only" aria-pressed="false">Only flagged</button></header>
<main>${pageIssues.length ? `<ul>${pageIssues.map(p => `<li>${esc(p)}</li>`).join('')}</ul>` : ''}${rows}</main>
<dialog><img alt=""></dialog>
<script>
const views=[...document.querySelectorAll('[data-v]')], dlg=document.querySelector('dialog');
views.forEach(b=>b.onclick=()=>{views.forEach(x=>x.setAttribute('aria-pressed',x===b));document.body.classList.toggle('one',b.dataset.v!=='all');document.querySelectorAll('figure').forEach(f=>f.classList.toggle('on',f.dataset.w===b.dataset.v));});
document.querySelector('select').onchange=e=>{if(e.target.value)document.getElementById(e.target.value).scrollIntoView();};
document.getElementById('only').onclick=e=>{e.target.setAttribute('aria-pressed',document.body.classList.toggle('only'));};
document.querySelector('main').onclick=e=>{if(e.target.tagName==='IMG'){dlg.firstElementChild.src=e.target.src;dlg.showModal();dlg.scrollTop=0;}};
dlg.onclick=()=>dlg.close();
</script></html>`);

// Contact sheets: many shots per image, for a quick look through by eye.
const sheetBrowser = await openBrowser();
const PER = 30;
for (const w of widths) {
  const shots = list.filter(i => i.shots[w]?.file);
  for (let n = 0; n * PER < shots.length; n++) {
    const html = join(out, 'sheets', `${w}-${n}.html`);
    writeFileSync(html, `<!doctype html><meta charset="utf-8"><style>body{margin:0;padding:8px;width:1784px;background:#b0b;display:grid;grid-template-columns:repeat(6,1fr);gap:8px;align-items:start;font:12px system-ui;color:#fff}img{display:block;max-width:100%;max-height:520px}</style>`
      + shots.slice(n * PER, (n + 1) * PER).map(i => `<div>${esc(i.key)} ${esc(i.block)}<img src="../${i.shots[w].file}"></div>`).join(''));
    await sheetBrowser.send('Emulation.setDeviceMetricsOverride', { width: 1800, height: 900, deviceScaleFactor: 1, mobile: false });
    await sheetBrowser.go(pathToFileURL(html).href);
    const height = await sheetBrowser.js('Promise.all([...document.images].map(i => i.decode().catch(() => 0))).then(() => document.documentElement.scrollHeight)');
    const shot = await sheetBrowser.send('Page.captureScreenshot', { format: 'png', captureBeyondViewport: true, clip: { x: 0, y: 0, width: 1800, height, scale: 1 } });
    writeFileSync(join(out, 'sheets', `${w}-${n}.png`), Buffer.from(shot.data, 'base64'));
    rmSync(html);
  }
}
await sheetBrowser.close();

const flagged = list.filter(i => Object.values(i.shots).some(s => s.issues.length)).length;
console.log(`\n${names.length} blocks, ${list.length} examples, ${flagged} flagged`);
pageIssues.forEach(p => console.log('  ' + p));
console.log(`Page:   ${openAt}\nSheets: ${join(out, 'sheets')}`);
process.exit(0);
