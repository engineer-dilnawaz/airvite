/**
 * A note typed into a new share link, as the small file it's shared as: its type from what was typed, its name from the
 * one given (or this device's), never clashing with a file already in the link. The Android app follows the same rules,
 * so one note gets one name and type wherever it's made.
 */

const MARKDOWN = [/^#{1,6} /, /^\s*([-*+]|\d+\.) /, /^```/, /^> /, /\[[^\]]+\]\([^)]+\)/, /^\|.*\|$/];
const CODE_ENDS = [";", "{", "}", ")", ","];
const CODE_STARTS = ["import ", "from ", "def ", "class ", "function ", "const ", "let ", "var ", "fun ", "val ", "public ", "private ", "#include", "package ", "return "];

function looksLikeJson(trimmed: string): boolean {
  if (!trimmed.startsWith("{") && !trimmed.startsWith("[")) return false;
  try {
    JSON.parse(trimmed);
    return true;
  } catch {
    return false;
  }
}

function looksLikeCode(lines: string[]): boolean {
  const full = lines.filter((l) => l.trim() !== "");
  if (full.length < 2) return false;
  const codeish = full.filter((l) => {
    const t = l.trim();
    return CODE_ENDS.some((e) => t.endsWith(e)) || CODE_STARTS.some((s) => t.startsWith(s)) || t.includes("=>");
  }).length;
  return codeish / full.length >= 0.3;
}

/** The name before the extension: the given one or the device's, with what files can't be called taken out. */
function baseName(name: string, deviceName: string): string {
  const clean = (s: string) =>
    s
      .replace(/[/\\:*?"<>|\u0000-\u001f\u007f]/g, "")
      .replace(/\s+/g, " ")
      .trim()
      .slice(0, 60)
      .trim();
  return clean(name.trim() || deviceName) || "Note";
}

export function noteFile(text: string, name: string, deviceName: string, taken: Set<string>): { fileName: string; content: string; mime: string } {
  const lines = text.split(/\r?\n/);
  const [ext, content, mime] = looksLikeJson(text.trim())
    ? [".json", text, "application/json"]
    : lines.some((l) => MARKDOWN.some((re) => re.test(l)))
      ? [".md", text, "text/markdown"]
      : looksLikeCode(lines)
        ? [".md", "```\n" + text + "\n```\n", "text/markdown"]
        : [".txt", text, "text/plain"];
  const base = baseName(name, deviceName);
  const lower = new Set([...taken].map((t) => t.toLowerCase()));
  let fileName = base + ext;
  for (let n = 2; lower.has(fileName.toLowerCase()); n++) fileName = `${base} ${n}${ext}`;
  return { fileName, content, mime };
}
