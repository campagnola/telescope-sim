// Headless-Chrome test harness: serves the project dir, loads a page, collects console
// output, optionally evaluates JS and saves a screenshot.
// usage: node agent_helpers/browse.mjs <page> [--eval "<js expr>"] [--shot out.png] [--wait ms] [--size WxH] [--gpu [--angle backend]]
// --gpu: hardware WebGL instead of SwiftShader (the default EGL vendor; for NVIDIA set
// __EGL_VENDOR_LIBRARY_FILENAMES=/usr/share/glvnd/egl_vendor.d/10_nvidia.json).
import http from 'node:http';
import fs from 'node:fs';
import path from 'node:path';
import { spawn } from 'node:child_process';

const root = path.resolve(path.dirname(new URL(import.meta.url).pathname), '..');
const args = process.argv.slice(2);
const page = args[0] || 'index.html';
const opt = (name, def) => { const i = args.indexOf(name); return i >= 0 ? args[i + 1] : def; };
const evalExprs = args.flatMap((a, i) => a === '--eval' ? [args[i + 1]] : []);
const shot = opt('--shot', null);
const wait = +opt('--wait', '1500');
const [W, H] = opt('--size', '1400x900').split('x').map(Number);

const mime = { '.html': 'text/html', '.js': 'text/javascript', '.mjs': 'text/javascript', '.css': 'text/css',
  '.png': 'image/png', '.jpg': 'image/jpeg', '.json': 'application/json', '.bin': 'application/octet-stream' };
const server = http.createServer((req, res) => {
  const p = path.join(root, decodeURIComponent(req.url.split('?')[0].split('#')[0]));
  fs.readFile(p, (err, data) => {
    if (err) { res.writeHead(404); res.end(); return; }
    res.writeHead(200, { 'Content-Type': mime[path.extname(p)] || 'application/octet-stream' });
    res.end(data);
  });
});
await new Promise(r => server.listen(0, r));
const port = server.address().port;

const userDir = fs.mkdtempSync('/tmp/claude-1000/-home-luke-docs-telescope-sim/chrome-');
const glFlags = args.includes('--gpu') ? [`--use-angle=${opt('--angle', 'gl-egl')}`, '--enable-gpu'] : ['--use-angle=swiftshader', '--enable-unsafe-swiftshader'];
const chrome = spawn('google-chrome', ['--headless=new', '--remote-debugging-port=0', `--user-data-dir=${userDir}`,
  ...glFlags, '--ignore-gpu-blocklist', `--window-size=${W},${H}`, 'about:blank'],
  { stdio: ['ignore', 'ignore', 'pipe'] });
const wsUrl = await new Promise((resolve, reject) => {
  let buf = '';
  chrome.stderr.on('data', d => { buf += d; const m = buf.match(/ws:\/\/[^\s]+/); if (m) resolve(m[0]); });
  setTimeout(() => reject(new Error('chrome did not start')), 15000);
});
const verRes = await fetch(wsUrl.replace('ws://', 'http://').replace(/\/devtools.*/, '/json/list'));
const target = (await verRes.json()).find(t => t.type === 'page');
const ws = new WebSocket(target.webSocketDebuggerUrl);
await new Promise(r => ws.addEventListener('open', r));
let id = 0; const pending = new Map();
ws.addEventListener('message', ev => {
  const msg = JSON.parse(ev.data);
  if (msg.id && pending.has(msg.id)) { pending.get(msg.id)(msg); pending.delete(msg.id); }
  else if (msg.method === 'Runtime.consoleAPICalled') {
    console.log(`[console.${msg.params.type}]`, msg.params.args.map(a => a.value ?? a.description).join(' '));
  } else if (msg.method === 'Runtime.exceptionThrown') {
    const d = msg.params.exceptionDetails;
    console.log('[exception]', d.exception?.description || d.text, d.url || '', d.lineNumber);
  } else if (msg.method === 'Log.entryAdded') {
    console.log(`[log.${msg.params.entry.level}]`, msg.params.entry.text, msg.params.entry.url || '');
  }
});
const send = (method, params = {}) => new Promise(r => { const i = ++id; pending.set(i, r); ws.send(JSON.stringify({ id: i, method, params })); });
await send('Runtime.enable'); await send('Log.enable'); await send('Page.enable');
await send('Emulation.setDeviceMetricsOverride', { width: W, height: H, deviceScaleFactor: 1, mobile: false });
await send('Page.navigate', { url: `http://localhost:${port}/${page}` });
await new Promise(r => setTimeout(r, wait));
for (const e of evalExprs) {
  const r = await send('Runtime.evaluate', { expression: e, awaitPromise: true, returnByValue: true, userGesture: true });
  console.log('[eval]', JSON.stringify(r.result?.result?.value ?? r.result?.exceptionDetails?.exception?.description ?? r.result));
}
if (shot) {
  const r = await send('Page.captureScreenshot', { format: 'png' });
  fs.writeFileSync(shot, Buffer.from(r.result.data, 'base64'));
  console.log('[shot]', shot);
}
ws.close(); const exited = new Promise(r => chrome.on("exit", r)); chrome.kill(); await exited; server.close();
try { fs.rmSync(userDir, { recursive: true, force: true, maxRetries: 10, retryDelay: 200 }); } catch { /* chrome may still be flushing its profile */ }
process.exit(0);
