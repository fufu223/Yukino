/**
 * Production QA script for website/dist:
 * Captures 1440x900 & 390x844 screenshots and runs interactive smoke assertions
 * via local Chrome/Edge over CDP.
 *
 * Usage:
 *   node scripts/qa-screenshot.mjs
 */
import fs from "node:fs";
import http from "node:http";
import os from "node:os";
import path from "node:path";
import { spawn } from "node:child_process";
import { fileURLToPath } from "node:url";

const scriptsDir = path.dirname(fileURLToPath(import.meta.url));
const rootDir = path.resolve(scriptsDir, "..");
const distDir = path.join(rootDir, "dist");
const shotDir = path.join(rootDir, "qa-screenshots");

if (!fs.existsSync(path.join(distDir, "index.html"))) {
  throw new Error(`dist/index.html not found at ${distDir}. Run pnpm build first.`);
}

const chromeCandidates = [
  process.env.CHROME_PATH,
  "C:/Program Files/Google/Chrome/Application/chrome.exe",
  "C:/Program Files (x86)/Google/Chrome/Application/chrome.exe",
  "C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe",
  "C:/Program Files/Microsoft/Edge/Application/msedge.exe",
].filter(Boolean);
const chromePath = chromeCandidates.find((c) => fs.existsSync(c));
if (!chromePath) throw new Error("Chrome or Edge was not found.");

const mime = {
  ".html": "text/html; charset=utf-8",
  ".css": "text/css; charset=utf-8",
  ".js": "text/javascript; charset=utf-8",
  ".json": "application/json; charset=utf-8",
  ".png": "image/png",
  ".webp": "image/webp",
  ".jpg": "image/jpeg",
  ".jpeg": "image/jpeg",
  ".svg": "image/svg+xml",
  ".ico": "image/x-icon",
  ".woff2": "font/woff2",
  ".wav": "audio/wav",
};

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

function startServer(base) {
  const resolved = path.resolve(base);
  const server = http.createServer((req, res) => {
    const url = new URL(req.url || "/", "http://127.0.0.1");
    let rel = decodeURIComponent(url.pathname);
    if (rel.endsWith("/")) rel += "index.html";
    const file = path.resolve(resolved, `.${rel}`);
    if (!file.startsWith(resolved + path.sep) && file !== resolved) {
      res.writeHead(403);
      res.end("forbidden");
      return;
    }
    fs.stat(file, (err, stat) => {
      if (err || !stat.isFile()) {
        res.writeHead(404);
        res.end("not found");
        return;
      }
      res.writeHead(200, {
        "content-type": mime[path.extname(file).toLowerCase()] || "application/octet-stream",
        "content-length": stat.size,
        "cache-control": "no-store",
      });
      fs.createReadStream(file).pipe(res);
    });
  });
  return new Promise((resolve) => server.listen(0, "127.0.0.1", () => resolve(server)));
}

class CDP {
  constructor(wsUrl) {
    this.wsUrl = wsUrl;
    this.id = 0;
    this.pending = new Map();
    this.listeners = new Map();
  }
  async connect() {
    this.ws = new WebSocket(this.wsUrl);
    await new Promise((res, rej) => {
      this.ws.addEventListener("open", res, { once: true });
      this.ws.addEventListener("error", rej, { once: true });
    });
    this.ws.addEventListener("message", (ev) => {
      const msg = JSON.parse(typeof ev.data === "string" ? ev.data : Buffer.from(ev.data).toString("utf8"));
      if (msg.id && this.pending.has(msg.id)) {
        const { resolve, reject, method } = this.pending.get(msg.id);
        this.pending.delete(msg.id);
        if (msg.error) reject(new Error(`${method}: ${msg.error.message}`));
        else resolve(msg.result);
      } else if (msg.method) {
        for (const h of this.listeners.get(msg.method) || []) h(msg.params || {});
      }
    });
  }
  send(method, params = {}) {
    const id = ++this.id;
    return new Promise((resolve, reject) => {
      this.pending.set(id, { resolve, reject, method });
      this.ws.send(JSON.stringify({ id, method, params }));
    });
  }
  on(method, fn) {
    if (!this.listeners.has(method)) this.listeners.set(method, []);
    this.listeners.get(method).push(fn);
  }
  once(method, timeoutMs = 20000) {
    return new Promise((resolve, reject) => {
      const timer = setTimeout(() => reject(new Error(`Timeout waiting for ${method}`)), timeoutMs);
      const handler = (p) => {
        clearTimeout(timer);
        this.listeners.set(method, (this.listeners.get(method) || []).filter((f) => f !== handler));
        resolve(p);
      };
      this.on(method, handler);
    });
  }
  close() {
    try { this.ws?.close(); } catch {}
  }
}

async function evalJs(cdp, expression, awaitPromise = false) {
  const res = await cdp.send("Runtime.evaluate", { expression, awaitPromise, returnByValue: true });
  if (res.exceptionDetails) {
    throw new Error(`Eval error: ${res.exceptionDetails.text}`);
  }
  return res.result?.value;
}

async function main() {
  fs.mkdirSync(shotDir, { recursive: true });
  const server = await startServer(distDir);
  const port = server.address().port;
  const userDataDir = fs.mkdtempSync(path.join(os.tmpdir(), "yukino-web-qa-"));
  const chrome = spawn(
    chromePath,
    [
      "--headless=new",
      "--disable-gpu",
      "--hide-scrollbars",
      "--no-first-run",
      "--no-default-browser-check",
      "--force-color-profile=srgb",
      "--remote-debugging-port=0",
      "--window-size=1440,900",
      `--user-data-dir=${userDataDir}`,
      "about:blank",
    ],
    { stdio: "ignore", windowsHide: true },
  );

  let cdp;
  try {
    const portFile = path.join(userDataDir, "DevToolsActivePort");
    let debugPort = 0;
    for (let i = 0; i < 120; i++) {
      if (fs.existsSync(portFile)) {
        debugPort = Number(fs.readFileSync(portFile, "utf8").trim().split(/\r?\n/)[0]);
        if (debugPort) break;
      }
      await sleep(100);
    }
    if (!debugPort) throw new Error("Chrome DevTools port not found.");

    let target;
    for (let i = 0; i < 50; i++) {
      const list = await (await fetch(`http://127.0.0.1:${debugPort}/json/list`)).json();
      target = list.find((t) => t.type === "page" && t.webSocketDebuggerUrl);
      if (target) break;
      await sleep(100);
    }
    cdp = new CDP(target.webSocketDebuggerUrl);
    await cdp.connect();
    await cdp.send("Page.enable");
    await cdp.send("Runtime.enable");
    await cdp.send("Network.enable");

    const errors = [];
    const reqUrls = new Map();
    cdp.on("Runtime.exceptionThrown", (p) => errors.push(`exception: ${p.exceptionDetails.text}`));
    cdp.on("Runtime.consoleAPICalled", (p) => {
      if (p.type === "error") errors.push(`console.error: ${p.args.map((a) => a.value || a.description || "").join(" ")}`);
    });
    cdp.on("Network.requestWillBeSent", (p) => reqUrls.set(p.requestId, p.request.url));
    cdp.on("Network.responseReceived", (p) => {
      if (p.response.status >= 400) errors.push(`HTTP ${p.response.status}: ${p.response.url}`);
    });
    cdp.on("Network.loadingFailed", (p) => {
      if (p.errorText !== "net::ERR_ABORTED") errors.push(`net fail: ${p.errorText} (${reqUrls.get(p.requestId) || p.requestId})`);
    });

    const viewports = [
      { key: "1440", width: 1440, height: 900, mobile: false },
      { key: "390", width: 390, height: 844, mobile: true },
    ];
    const report = { generatedAt: new Date().toISOString(), viewports: [], smoke: {} };

    for (const vp of viewports) {
      errors.length = 0;
      await cdp.send("Emulation.setDeviceMetricsOverride", {
        width: vp.width,
        height: vp.height,
        deviceScaleFactor: 1,
        mobile: vp.mobile,
        screenWidth: vp.width,
        screenHeight: vp.height,
      });
      await cdp.send("Emulation.setTouchEmulationEnabled", { enabled: vp.mobile, maxTouchPoints: vp.mobile ? 5 : 1 });

      const loaded = cdp.once("Page.loadEventFired");
      await cdp.send("Page.navigate", { url: `http://127.0.0.1:${port}/` });
      await loaded;
      await evalJs(cdp, `document.fonts.ready.then(() => true)`, true);
      await evalJs(
        cdp,
        `Promise.all(Array.from(document.images).map(img => img.complete ? true : new Promise(r => { img.onload = r; img.onerror = r; })))`,
        true,
      );
      await sleep(500);
      await evalJs(cdp, "window.scrollTo(0, 0)");
      await sleep(200);

      const metrics = await evalJs(
        cdp,
        `(() => {
          const doc = document.documentElement;
          const imgs = Array.from(document.images);
          return {
            viewportWidth: window.innerWidth,
            clientWidth: doc.clientWidth,
            scrollWidth: doc.scrollWidth,
            scrollHeight: doc.scrollHeight,
            horizontalOverflow: doc.scrollWidth > doc.clientWidth + 1,
            imageCount: imgs.length,
            brokenImages: imgs.filter(i => !(i.complete && i.naturalWidth > 0)).map(i => i.getAttribute('src')),
            serifLoaded: document.fonts.check('700 32px "Noto Serif SC"', '奉仕部'),
            sansLoaded: document.fonts.check('500 16px "Noto Sans SC"', '关于'),
            monoLoaded: document.fonts.check('400 12px "DM Mono"', 'YUKINO'),
          };
        })()`,
      );

      const heroShot = await cdp.send("Page.captureScreenshot", { format: "png", fromSurface: true });
      fs.writeFileSync(path.join(shotDir, `${vp.key}-hero.png`), Buffer.from(heroShot.data, "base64"));

      const layout = await cdp.send("Page.getLayoutMetrics");
      const fullH = Math.ceil((layout.cssContentSize || layout.contentSize).height);
      const fullShot = await cdp.send("Page.captureScreenshot", {
        format: "png",
        fromSurface: true,
        captureBeyondViewport: true,
        clip: { x: 0, y: 0, width: vp.width, height: fullH, scale: 1 },
      });
      fs.writeFileSync(path.join(shotDir, `${vp.key}-full.png`), Buffer.from(fullShot.data, "base64"));

      console.log(
        `${vp.key}px: ${metrics.scrollWidth}/${metrics.clientWidth}px wide, ${metrics.scrollHeight}px tall, ` +
          `${metrics.imageCount} imgs, broken=${metrics.brokenImages.length}, errors=${errors.length}, ` +
          `fonts(serif=${metrics.serifLoaded}, sans=${metrics.sansLoaded}, mono=${metrics.monoLoaded})`,
      );
      report.viewports.push({ key: vp.key, metrics, errors: Array.from(new Set(errors)) });

      if (vp.key === "1440") {
        // Desktop interactive smoke assertions
        const smoke = await evalJs(
          cdp,
          `(async () => {
            const wait = ms => new Promise(r => setTimeout(r, ms));
            // 1. Pod dress swap
            document.querySelector('[data-pod-act="dress"]').click();
            await wait(80);
            const podStrip = getComputedStyle(document.getElementById('pod-strip')).backgroundImage;
            const podFormName = document.getElementById('pod-form-name').textContent;

            // 2. 3-state bubble mode
            document.querySelector('[data-ruby-mode="jp"]').click();
            await wait(50);
            const hasRtInJp = document.querySelectorAll('#demo-bubble-jp rt').length;
            const hasCnInJp = Boolean(document.getElementById('demo-bubble-cn'));
            document.querySelector('[data-ruby-mode="both"]').click();
            await wait(50);
            const hasRtInBoth = document.querySelectorAll('#demo-bubble-jp rt').length;
            const hasCnInBoth = Boolean(document.getElementById('demo-bubble-cn'));

            // 3. Screenshot tab switch
            document.querySelector('[data-shot-tab="quickask"]').click();
            await wait(80);
            const shotSrc = document.getElementById('app-shot-img').getAttribute('src');

            // 4. Wardrobe Dock switch to twintail_dress (05 / 10)
            document.querySelector('[data-wardrobe-btn="twintail_dress"]').click();
            await wait(80);
            const wardrobeStrip = getComputedStyle(document.getElementById('wardrobe-strip')).backgroundImage;
            const wardrobeIdx = document.getElementById('wardrobe-index').textContent;

            // 5. Command tab + copy toast
            document.querySelector('[data-cmd-tab="build"]').click();
            await wait(60);
            document.getElementById('copy-cmd-btn').click();
            await wait(250);
            const toastText = document.querySelector('[role="status"]').textContent;

            return {
              podSwapped: podStrip.includes('summer_uniform-idle.webp') && podFormName.includes('夏季校服'),
              bubbleJpClean: hasRtInJp === 0 && !hasCnInJp,
              bubbleBothOk: hasRtInBoth > 0 && hasCnInBoth,
              shotQuickAskOk: shotSrc.includes('cdp-quick-ask.png'),
              wardrobeOk: wardrobeStrip.includes('twintail_dress-idle.webp') && wardrobeIdx.trim() === '05 / 10',
              toastOk: toastText.length > 0,
              toastText,
            };
          })()`,
          true,
        );
        report.smoke.desktop = smoke;
        console.log("Desktop smoke:", JSON.stringify(smoke));
      } else {
        // Mobile drawer open + ESC close smoke assertion
        const mSmoke = await evalJs(
          cdp,
          `(async () => {
            const wait = ms => new Promise(r => setTimeout(r, ms));
            const btn = document.querySelector('button[aria-controls="mobile-nav-drawer"]');
            btn.click();
            await wait(80);
            const opened = Boolean(document.getElementById('mobile-nav-drawer'));
            document.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true }));
            await wait(80);
            const closed = !document.getElementById('mobile-nav-drawer');
            return { mobileDrawerOpened: opened, mobileDrawerClosedOnEsc: closed };
          })()`,
          true,
        );
        report.smoke.mobile = mSmoke;
        console.log("Mobile smoke:", JSON.stringify(mSmoke));
      }
    }

    fs.writeFileSync(path.join(shotDir, "report.json"), JSON.stringify(report, null, 2), "utf8");

    const allOk =
      report.viewports.every((v) => !v.metrics.horizontalOverflow && v.metrics.brokenImages.length === 0 && v.errors.length === 0) &&
      Object.values(report.smoke.desktop).every(Boolean) &&
      Object.values(report.smoke.mobile).every(Boolean);

    if (!allOk) {
      console.error("QA FAILED! Check qa-screenshots/report.json");
      process.exitCode = 1;
    } else {
      console.log("ALL QA CHECKS & SMOKE ASSERTIONS PASSED.");
    }
  } finally {
    if (cdp) cdp.close();
    try { chrome.kill(); } catch {}
    await new Promise((r) => server.close(r));
    await sleep(300);
    try { fs.rmSync(userDataDir, { recursive: true, force: true }); } catch {}
  }
}

main().catch((err) => {
  console.error(err);
  process.exitCode = 1;
});
