// Builds the browser guest page every host hands out from the web app's own components: app/guest/main.tsx bundled
// with esbuild, globals.css compiled by Tailwind over app/**, all in one file with nothing fetched from anywhere (a host
// serves it on a Wi-Fi with no internet). The same page for both hosts: the Android app's
// (android/app/src/main/assets/guest/guest.html) and the laptop's (out/guest.html, which the desktop app ships with the
// web app and the LAN server serves at /g).
// Run after changing anything the guest page draws: npx tsx apps/web/scripts/guest-page.mts
// The web build runs it with --laptop after its export, writing only the laptop's copy.
import { existsSync, readFileSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { build, type Plugin } from "esbuild";
import { compile, optimize } from "@tailwindcss/node";
import { Scanner } from "@tailwindcss/oxide";

const web = join(dirname(fileURLToPath(import.meta.url)), "..");
const app = join(web, "app");
const repo = join(web, "../..");
const android = join(repo, "android/app/src/main/assets/guest/guest.html");
/** The laptop's copy, in the web app's export, once there is one. */
const laptop = join(web, "out/guest.html");
const laptopOnly = process.argv.includes("--laptop");
const outs = [...(laptopOnly ? [] : [android]), ...(existsSync(join(web, "out")) ? [laptop] : [])];

/** A worker's code as a page-made address: built here, or for HEIC, one that says it can't. */
async function workerCode(file: string): Promise<string> {
  // libheif is over a megabyte: the guest page doesn't bring it. A host's HEIC photo comes as the host's JPEG of it,
  // handed back as it is; the guest's own is drawn by the browser where it can (Safari), else it says so and the photo
  // shows as a file to save.
  if (file.endsWith("heic.worker.ts"))
    return `onmessage=async function(e){var d=e.data,b=new Uint8Array(d.bytes);try{if(b[0]===255&&b[1]===216&&b[2]===255)return postMessage({id:d.id,jpeg:new Blob([b],{type:"image/jpeg"})});var p=await createImageBitmap(new Blob([b])),s=Math.min(1,d.side/Math.max(p.width,p.height)),c=new OffscreenCanvas(Math.max(1,Math.round(p.width*s)),Math.max(1,Math.round(p.height*s))),x=c.getContext("2d");x.imageSmoothingQuality="high";x.drawImage(p,0,0,c.width,c.height);p.close();postMessage({id:d.id,jpeg:await c.convertToBlob({type:"image/jpeg",quality:0.85})})}catch(r){postMessage({id:d.id,error:"This browser can't show HEIC photos"})}}`;
  // pdf.js's worker is already one module of its own.
  if (file.endsWith(".mjs")) return readFileSync(file, "utf8");
  const result = await build({ entryPoints: [file], bundle: true, write: false, minify: true, format: "iife", target: "es2020", platform: "browser", define: { "process.env.NODE_ENV": '"production"' } });
  return result.outputFiles[0]!.text;
}

/**
 * `new Worker(new URL("./x.worker.ts", import.meta.url), …)`, as Next builds it, becomes a worker from a blob; a picture
 * the app reads from public/ ("/zip-folder.svg"), which the phone doesn't serve, a data URL.
 */
const workers: Plugin = {
  name: "inline-workers",
  setup(b) {
    b.onLoad({ filter: /app\/[^/]+\.tsx$/ }, async (args) => {
      let source = readFileSync(args.path, "utf8");
      const pictures = /"\/([A-Za-z0-9_.-]+\.svg)"/g;
      if (!source.includes("import.meta.url") && !pictures.test(source)) return undefined;
      source = source.replace(pictures, (_, name: string) => JSON.stringify(`data:image/svg+xml;base64,${readFileSync(join(web, "public", name)).toString("base64")}`));
      const found = [...source.matchAll(/new Worker\(new URL\((["'])(.+?)\1, import\.meta\.url\)(, \{ type: "module" \})?\)/g)];
      for (const [i, [whole, , spec, module]] of found.entries()) {
        const file = spec!.startsWith(".") ? join(dirname(args.path), spec!) : join(repo, "node_modules", spec!);
        const code = await workerCode(file);
        source = source.replace(
          whole,
          `new Worker(URL.createObjectURL(new Blob([__worker${i}], { type: "text/javascript" }))${module && file.endsWith(".mjs") ? ', { type: "module" }' : ""})`,
        );
        source = `const __worker${i} = ${JSON.stringify(code)};\n${source}`;
      }
      return { contents: source, loader: "tsx" };
    });
  },
};

async function script(): Promise<string> {
  const result = await build({
    entryPoints: [join(app, "guest/main.tsx")],
    bundle: true,
    write: false,
    minify: true,
    format: "iife",
    target: "es2020",
    platform: "browser",
    jsx: "automatic",
    define: { "process.env.NODE_ENV": '"production"' },
    plugins: [workers],
    logLevel: "warning",
  });
  // Nothing in it may end the <script> it's written into.
  return result.outputFiles[0]!.text.replace(/<\/script/gi, "<\\/script");
}

/** Roboto as the app has it, Latin only (the other scripts fall back to the device's font), inlined. */
function fonts(): string {
  const css = readFileSync(join(app, "roboto.css"), "utf8");
  return [...css.matchAll(/@font-face\s*{[^}]*}/g)]
    .map(([face]) => face)
    .filter((face) => /roboto-latin-\d/.test(face))
    .map((face) => face.replace(/url\(\/fonts\/([^)]+)\)/, (_, name: string) => `url(data:font/woff2;base64,${readFileSync(join(web, "public/fonts", name)).toString("base64")})`))
    .join("\n");
}

async function styles(): Promise<string> {
  const css = readFileSync(join(app, "globals.css"), "utf8").replace('url("/walls/doodles.svg")', () => `url("data:image/svg+xml;base64,${readFileSync(join(web, "public/walls/doodles.svg")).toString("base64")}")`);
  const compiler = await compile(css, { base: app, onDependency: () => {} });
  const scanner = new Scanner({ sources: [{ base: app, pattern: "**/*", negated: false }] });
  const built = compiler.build(scanner.scan());
  return optimize(`${fonts()}\n${built}`, { minify: true }).code;
}

// Its icons travel inside it, as everything else does: the Home Screen showed a letter without them.
const [js, css] = await Promise.all([script(), styles()]);
const html = `<!doctype html>
<html lang="en" class="h-full antialiased">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1, viewport-fit=cover, interactive-widget=resizes-content">
<meta name="color-scheme" content="light dark">
<title>AirVite</title>
<link rel="icon" href="data:image/svg+xml;base64,${readFileSync(join(app, "icon.svg")).toString("base64")}">
<link rel="apple-touch-icon" href="data:image/png;base64,${readFileSync(join(app, "apple-icon.png")).toString("base64")}">
<style>${css}</style>
</head>
<body class="min-h-full">
<div id="root"></div>
<script>${js}</script>
</body>
</html>
`;
const kb = (n: number) => `${Math.round(n / 1024).toLocaleString()} KB`;
for (const out of outs) {
  writeFileSync(out, html);
  console.log(`${out}: ${kb(Buffer.byteLength(html))} (script ${kb(Buffer.byteLength(js))}, styles ${kb(Buffer.byteLength(css))})`);
}
