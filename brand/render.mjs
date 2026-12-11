import { chromium } from "playwright";
import fs from "node:fs";
import path from "node:path";
import { execFileSync } from "node:child_process";

const ROOT = "D:/Documents/WorkBuddy/spaces/2026_12_04_23-06-35";
const BRAND = path.join(ROOT, "brand");
const OUT = path.join(BRAND, "output");
fs.mkdirSync(OUT, { recursive: true });

async function render({ file, viewBox, scale = 2 }) {
  const svg = fs.readFileSync(path.join(BRAND, file), "utf8");
  const [w, h] = viewBox;
  const html = `<!DOCTYPE html>
<html><head><style>
body{margin:0;background:transparent;display:flex;align-items:center;justify-content:center;height:100vh}
</style></head><body>${svg}</body></html>`;
  const htmlPath = path.join(BRAND, "_render.html");
  fs.writeFileSync(htmlPath, html);

  const browser = await chromium.launch();
  const page = await browser.newPage({
    viewport: { width: w, height: h },
    deviceScaleFactor: scale,
  });
  await page.goto("file:///" + htmlPath.replace(/\\/g, "/"));
  await page.waitForTimeout(200);
  const el = await page.$("svg");
  const buf = await el.screenshot({ type: "png", omitBackground: true });
  await browser.close();
  return buf;
}

function resize(buf, size) {
  const out = path.join(OUT, `_tmp_${size}.png`);
  fs.writeFileSync(out, buf);
  execFileSync("python", [
    "-c",
    `from PIL import Image; img=Image.open(r'${out}'); img=img.convert('RGBA').resize((${size},${size}), Image.LANCZOS); img.save(r'${out}')`,
  ]);
  return fs.readFileSync(out);
}

// Main mark
const mark512 = await render({ file: "crafttodo-mark.svg", viewBox: [512, 512], scale: 1 });
fs.writeFileSync(path.join(OUT, "crafttodo-mark-512.png"), mark512);
for (const size of [64, 128, 256]) {
  fs.writeFileSync(path.join(OUT, `crafttodo-mark-${size}.png`), resize(mark512, size));
}

// Small mark for favicon
const small512 = await render({ file: "crafttodo-mark-small.svg", viewBox: [512, 512], scale: 1 });
for (const size of [16, 32, 48]) {
  fs.writeFileSync(path.join(OUT, `crafttodo-mark-${size}.png`), resize(small512, size));
}

// Horizontal logo
const logo = await render({ file: "crafttodo-logo.svg", viewBox: [720, 160], scale: 2 });
fs.writeFileSync(path.join(OUT, "crafttodo-logo.png"), logo);

// Web favicon / manifest
fs.writeFileSync(path.join(OUT, "apple-touch-icon.png"), resize(mark512, 180));
fs.writeFileSync(path.join(OUT, "web-app-manifest-192x192.png"), resize(mark512, 192));
fs.writeFileSync(path.join(OUT, "web-app-manifest-512x512.png"), mark512);

// Tauri icon set
fs.writeFileSync(path.join(OUT, "tauri-icon-32.png"), resize(small512, 32));
fs.writeFileSync(path.join(OUT, "tauri-icon-128.png"), resize(mark512, 128));
fs.writeFileSync(path.join(OUT, "tauri-icon-256.png"), resize(mark512, 256));
fs.writeFileSync(path.join(OUT, "tauri-icon-512.png"), mark512);

// ICO and ICNS via dedicated Python scripts
execFileSync("python", [path.join(BRAND, "build_ico.py"), OUT]);
execFileSync("python", [path.join(BRAND, "build_icns.py"), OUT]);

// Clean temp files
for (const f of fs.readdirSync(OUT)) if (f.startsWith("_tmp_")) fs.unlinkSync(path.join(OUT, f));

console.log("brand outputs written to", OUT);
