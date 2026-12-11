import { execFile } from "node:child_process";
import { userInfo } from "node:os";

/**
 * What this laptop's own window is first offered as its name: the name its owner gave the computer on a Mac
 * ("Sara’s MacBook Pro", from Sharing settings), elsewhere their account's name with the computer ("Sara’s PC").
 * Undefined when neither can be read; the window then keeps its guess from the browser.
 */
export async function computerName(platform = process.platform): Promise<string | undefined> {
  if (platform === "darwin") {
    const name = await new Promise<string>((resolve) =>
      execFile("scutil", ["--get", "ComputerName"], { timeout: 2000 }, (err, out) => resolve(err ? "" : out.trim())),
    );
    if (name) return name;
  }
  try {
    const first = userInfo().username.split(/[^\p{L}]/u)[0];
    if (first && first.length > 1) return `${first[0].toUpperCase()}${first.slice(1)}’s ${platform === "darwin" ? "Mac" : "PC"}`;
  } catch {
    // No account to read (some containers): nothing to offer.
  }
  return undefined;
}
