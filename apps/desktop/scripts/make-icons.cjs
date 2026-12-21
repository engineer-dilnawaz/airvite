// Draws AirVite's icon (an A and a V crossing, the A's bar a Wi-Fi arc) and writes every size the Mac app, the
// chat app and the website use. Run with Electron, which renders the SVG: `npm run icons`.
const { app, BrowserWindow } = require("electron");
const { writeFileSync } = require("node:fs");
const { join } = require("node:path");

const root = join(__dirname, "../../..");

/**
 * The icon on a 1024 grid. `inset` and `radius` shape the green tile: the Mac app uses Apple's grid (a rounded
 * square with a margin); browser icons fill their square. `mark` sizes the letters (1: about two thirds of the tile
 * wide), smaller for icons a launcher crops to a circle. `mono` is the black menu bar version, which macOS recolours.
 * The same mark as the Android app's (ic_launcher_foreground.xml), drawn on its 108 grid. `test` is AirVite Test's,
 * the beta's: the letters move up for an amber TEST pill (white on #B45309, 5:1), or in the menu bar, where words
 * are too small to read, a dot with a T cut out of it.
 */
function svg({ inset = 0, radius = 0, mark = 1, mono = false, test = false }) {
  const tile = 1024 - inset * 2;
  const k = (tile / 108) * mark;
  const fg = mono ? "#000" : "#fff";
  const lift = test ? (mono ? 80 : 70) : 0;
  const shift = test && mono ? 80 : 0;
  const badge = !test
    ? ""
    : mono
      ? `<mask id="t"><rect width="1024" height="1024" fill="#fff"/><path d="M682 704 H902 M792 704 V924" stroke="#000" stroke-width="64" stroke-linecap="round"/></mask><circle cx="792" cy="792" r="232" fill="#000" mask="url(#t)"/>`
      : `<rect x="252" y="${1024 - inset - 250}" width="520" height="170" rx="85" fill="#B45309"/><text x="512" y="${1024 - inset - 165}" dy="0.36em" text-anchor="middle" fill="#fff" font-family="-apple-system, 'Helvetica Neue', Arial, sans-serif" font-weight="800" font-size="120" letter-spacing="10">TEST</text>`;
  return `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 1024 1024">
  <defs>
    <linearGradient id="g" x1="0.2" y1="0" x2="0.8" y2="1"><stop offset="0" stop-color="#5EEAB0"/><stop offset="0.5" stop-color="#10B981"/><stop offset="1" stop-color="#047857"/></linearGradient>
    <radialGradient id="shine" cx="0.25" cy="0.1" r="0.7"><stop offset="0" stop-color="#fff" stop-opacity="0.35"/><stop offset="1" stop-color="#fff" stop-opacity="0"/></radialGradient>
  </defs>
  ${mono ? "" : `<rect x="${inset}" y="${inset}" width="${tile}" height="${tile}" rx="${radius}" fill="url(#g)"/><rect x="${inset}" y="${inset}" width="${tile}" height="${tile}" rx="${radius}" fill="url(#shine)"/>`}
  <g transform="translate(${512 - shift} ${512 - lift}) scale(${k}) translate(-54 -55)" fill="none" stroke="${fg}" stroke-linecap="round" stroke-linejoin="round">
    <path d="M22 78 L39 32 L56 78" stroke-width="9"/>
    <path d="M52 32 L69 78 L86 32" stroke-width="9"/>
    <path d="M30 63 Q39 55 48 63" stroke-width="6"/>
  </g>${badge && `\n  ${badge}`}
</svg>`;
}

const mac = svg({ inset: 100, radius: 185, mark: 0.9 });
const favicon = svg({ radius: 230, mark: 1 });
// iOS rounds home screen icons itself and needs an opaque square; Android crops the same icon to a circle, so the letters sit inside it.
const touch = svg({ mark: 0.85 });
// Android crops home screen icons to a circle or squircle: the letters stay inside its safe middle.
const maskable = svg({ mark: 0.75 });
const tray = svg({ mark: 1.3, mono: true });
const macTest = svg({ inset: 100, radius: 185, mark: 0.8, test: true });
const trayTest = svg({ mark: 1.05, mono: true, test: true });

/** One hidden window draws every size, top-left, and each is captured from there. */
let win;
async function render(source, size, out) {
  const page = `<html><body style="margin:0;background:transparent"><img width="${size}" height="${size}" src="data:image/svg+xml;base64,${Buffer.from(source).toString("base64")}"></body></html>`;
  await win.loadURL(`data:text/html;base64,${Buffer.from(page).toString("base64")}`);
  await new Promise((resolve) => setTimeout(resolve, 200));
  const image = await win.webContents.capturePage({ x: 0, y: 0, width: size, height: size });
  writeFileSync(join(root, out), image.toPNG());
}

app.commandLine.appendSwitch("force-device-scale-factor", "1");
app.whenReady().then(async () => {
  win = new BrowserWindow({
    width: 1024,
    height: 1024,
    show: false,
    transparent: true,
    frame: false,
    webPreferences: { offscreen: true },
  });
  writeFileSync(join(root, "apps/web/app/icon.svg"), favicon);
  writeFileSync(join(root, "site/icon.svg"), favicon);
  writeFileSync(join(root, "apps/site/public/icon.svg"), favicon);
  await render(mac, 1024, "apps/desktop/assets/icon.png");
  await render(touch, 180, "apps/web/app/apple-icon.png");
  await render(touch, 180, "site/apple-touch-icon.png");
  await render(touch, 180, "apps/site/public/apple-touch-icon.png");
  await render(maskable, 512, "apps/web/public/icon-maskable-512.png");
  await render(touch, 192, "apps/web/public/icon-192.png");
  await render(touch, 512, "apps/web/public/icon-512.png");
  await render(tray, 18, "apps/desktop/assets/trayTemplate.png");
  await render(tray, 36, "apps/desktop/assets/trayTemplate@2x.png");
  await render(macTest, 1024, "apps/desktop/assets/icon-test.png");
  await render(trayTest, 18, "apps/desktop/assets/trayTestTemplate.png");
  await render(trayTest, 36, "apps/desktop/assets/trayTestTemplate@2x.png");
  app.quit();
});
