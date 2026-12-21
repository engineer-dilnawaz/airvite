"use client";

import { useEffect, useState } from "react";
import { Import } from "iconsax-react";
import { buttonVariants } from "@/components/ui/button";
import { cn } from "@/lib/utils";
import { useRecommended } from "@/lib/platform";

const REPO = "engineer-dilnawaz/airvite";
const RELEASES = `https://github.com/${REPO}/releases`;

/** AirVite Test's files on each beta pre-release, named as .github/workflows/beta.yml publishes them. */
const FILES = [
  { file: "AirVite-Test.apk", label: "Android", key: "android" },
  { file: "AirVite-Test-mac-arm64.dmg", label: "Mac (Apple silicon)", key: "mac-arm64" },
  { file: "AirVite-Test-mac-x64.dmg", label: "Mac (Intel)", key: "mac-x64" },
  { file: "AirVite-Test-win-x64.exe", label: "Windows", key: "win-x64" },
] as const;

interface Beta {
  version: string;
  page: string;
  links: Partial<Record<(typeof FILES)[number]["file"], string>>;
}

type GitHubRelease = { tag_name: string; html_url: string; prerelease: boolean; draft: boolean; assets: { name: string; browser_download_url: string }[] };

/** The newest beta pre-release with AirVite Test's files; GitHub lists the newest first. */
async function newestBeta(): Promise<Beta | null> {
  const response = await fetch(`https://api.github.com/repos/${REPO}/releases?per_page=30`, { headers: { Accept: "application/vnd.github+json" } });
  if (!response.ok) throw new Error(`GitHub answered ${response.status}`);
  const beta = ((await response.json()) as GitHubRelease[]).find((r) => r.prerelease && !r.draft && r.assets.some((a) => a.name.startsWith("AirVite-Test")));
  if (!beta) return null;
  const links = Object.fromEntries(beta.assets.filter((a) => FILES.some((f) => f.file === a.name)).map((a) => [a.name, a.browser_download_url]));
  return { version: beta.tag_name.replace(/^v/, ""), page: beta.html_url, links };
}

/**
 * Beta testing: AirVite Test, the next release before everyone gets it. The buttons link the newest beta's files,
 * asked of GitHub in the browser; until it answers, or if it can't, they lead to the releases page.
 */
export function BetaTesting() {
  // undefined while asking GitHub; null when there's no beta, or GitHub couldn't be asked.
  const [beta, setBeta] = useState<Beta | null | undefined>(undefined);
  const [failed, setFailed] = useState(false);
  const recommended = useRecommended();
  useEffect(() => {
    newestBeta().then(setBeta, () => {
      setBeta(null);
      setFailed(true);
    });
  }, []);

  const status =
    beta === undefined
      ? "Looking for the newest beta…"
      : beta
        ? `Newest beta: ${beta.version}`
        : failed
          ? "Couldn’t reach GitHub. The buttons open the releases page, where betas are marked Pre-release."
          : "No beta right now. The buttons open the releases page.";

  return (
    <section id="beta" className="scroll-mt-14 border-b py-20">
      <div className="mx-auto max-w-3xl px-5">
        <h2 className="text-4xl font-semibold tracking-tighter sm:text-5xl">Beta testing</h2>
        <p className="mt-4 text-[17px] leading-relaxed text-muted-foreground">
          Try the next version of AirVite before everyone gets it, and tell us what breaks. The beta installs beside AirVite as a separate app,{" "}
          <span className="font-medium text-foreground">AirVite Test</span>, with TEST on its icon. It keeps its own chats, files and settings, so your
          AirVite stays as it is, and it talks to every AirVite on your Wi-Fi like any other copy. It updates itself to each new beta.
        </p>
        <div className="mt-8 grid gap-2 sm:grid-cols-2">
          {FILES.map(({ file, label, key }) => (
            <a
              key={file}
              href={beta?.links[file] ?? beta?.page ?? RELEASES}
              className={cn(buttonVariants({ variant: key === recommended ? "default" : "secondary", size: "lg" }), "h-11 justify-start gap-2 px-4 text-[15px]")}
            >
              <Import size={20} color="currentColor" />
              {label}
              {key === recommended && <span className="ml-auto rounded-full bg-black/15 px-2 py-0.5 text-xs font-medium dark:bg-white/25">This device</span>}
            </a>
          ))}
        </div>
        <p className="mt-4 text-sm text-muted-foreground" aria-live="polite">
          {status}{" "}
          <a href={beta?.page ?? RELEASES} className="font-medium text-foreground underline underline-offset-4 hover:text-primary">
            {beta ? "Release notes" : "All releases"}
          </a>
        </p>
      </div>
    </section>
  );
}
