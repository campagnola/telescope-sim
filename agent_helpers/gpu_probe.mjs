// WebGL renderer (and the float extensions the simulator needs) of a visible, non-headless Chrome
// window with a throwaway profile, to find the launch environment and flags that put Chrome on a
// given GPU. The window closes after reporting.
// usage: [ENV=...] node agent_helpers/gpu_probe.mjs [chrome flags...]
import http from 'node:http';
import fs from 'node:fs';
import { spawn } from 'node:child_process';

const page = `<body><script>
const gl = document.createElement('canvas').getContext('webgl2');
const e = gl.getExtension('WEBGL_debug_renderer_info');
fetch('/report', { method: 'POST', body: [gl.getParameter(e.UNMASKED_RENDERER_WEBGL),
  ...['EXT_color_buffer_float', 'EXT_float_blend'].filter(x => gl.getExtension(x))].join(' | ') });
</script>`;

let chrome;
const finish = msg => { console.log(msg); chrome.kill(); server.close(); };
const server = http.createServer((req, res) => {
  if (req.url !== '/report') { res.writeHead(200, { 'Content-Type': 'text/html' }); res.end(page); return; }
  let body = '';
  req.on('data', d => { body += d; });
  req.on('end', () => { res.end(); finish(body); });
});
await new Promise(r => server.listen(0, r));

const userDir = fs.mkdtempSync('/tmp/claude-1000/-home-luke-docs-telescope-sim/chrome-');
chrome = spawn('google-chrome', [`--user-data-dir=${userDir}`, '--no-first-run', '--no-default-browser-check',
  ...process.argv.slice(2), `http://localhost:${server.address().port}/`], { stdio: 'ignore' });
chrome.on('exit', () => fs.rmSync(userDir, { recursive: true, force: true }));
setTimeout(() => finish('no report within 20 s'), 20000).unref();
