// Search helpers shared by the editor (Find/Replace/Mark) and the main process
// (Find in Files). Mirrors Notepad++'s three search modes.

export type SearchMode = "normal" | "extended" | "regex";

export interface SearchOptions {
  query: string;
  mode: SearchMode;
  matchCase: boolean;
  wholeWord: boolean;
  dotMatchesNewline?: boolean;
}

function escapeRegex(s: string): string {
  return s.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
}

// Extended mode: \n \r \t \0 \\ \xNN \uNNNN \oNNN \dNNN \bNNNNNNNN
export function expandExtended(s: string): string {
  return s.replace(/\\(n|r|t|0|\\|x[0-9a-fA-F]{2}|u[0-9a-fA-F]{4}|o[0-7]{3}|d\d{3}|b[01]{8})/g, (_m, g: string) => {
    switch (g[0]) {
      case "n": return "\n";
      case "r": return "\r";
      case "t": return "\t";
      case "0": return "\0";
      case "\\": return "\\";
      case "x": return String.fromCharCode(parseInt(g.slice(1), 16));
      case "u": return String.fromCharCode(parseInt(g.slice(1), 16));
      case "o": return String.fromCharCode(parseInt(g.slice(1), 8));
      case "d": return String.fromCharCode(parseInt(g.slice(1), 10));
      case "b": return String.fromCharCode(parseInt(g.slice(1), 2));
    }
    return g;
  });
}

export function buildRegex(o: SearchOptions, global = true): RegExp {
  let src: string;
  if (o.mode === "regex") src = o.query;
  else if (o.mode === "extended") src = escapeRegex(expandExtended(o.query));
  else src = escapeRegex(o.query);
  if (o.wholeWord) src = `(?<![\\w])(?:${src})(?![\\w])`;
  let flags = "mu";
  if (global) flags += "g";
  if (!o.matchCase) flags += "i";
  if (o.mode === "regex" && o.dotMatchesNewline) flags += "s";
  return new RegExp(src, flags);
}

export function expandReplacement(o: SearchOptions, replacement: string): string {
  if (o.mode === "extended") return expandExtended(replacement).replace(/\$/g, "$$$$");
  if (o.mode === "normal") return replacement.replace(/\$/g, "$$$$");
  // Regex mode: Notepad++ uses \1 style backrefs and \n escapes; translate to JS.
  return replacement
    .replace(/\\(\d)/g, "$$$1")
    .replace(/\\n/g, "\n")
    .replace(/\\r/g, "\r")
    .replace(/\\t/g, "\t");
}

export interface Match { from: number; to: number; }

export function findAll(text: string, re: RegExp, limit = 200000): Match[] {
  const out: Match[] = [];
  re.lastIndex = 0;
  let m: RegExpExecArray | null;
  while ((m = re.exec(text)) && out.length < limit) {
    out.push({ from: m.index, to: m.index + m[0].length });
    if (m[0].length === 0) re.lastIndex++;
  }
  return out;
}

// Convert a glob like "*.js *.ts !*.min.js" into include/exclude regexes.
export function globFilters(filter: string): { include: RegExp[]; exclude: RegExp[] } {
  const parts = filter.split(/[\s;]+/).filter(Boolean);
  const toRe = (g: string) => new RegExp("^" + g.split("*").map(escapeRegex).join(".*").replace(/\\\?/g, ".") + "$", "i");
  const include: RegExp[] = [];
  const exclude: RegExp[] = [];
  for (const p of parts) {
    if (p.startsWith("!")) exclude.push(toRe(p.slice(1).replace(/^\+\\?/, "")));
    else include.push(p === "*.*" || p === "*" ? /.*/ : toRe(p));
  }
  if (!include.length) include.push(/.*/);
  return { include, exclude };
}
