// Pure text transforms behind the Edit menu and the built-in "plugins".

export function convertCase(s: string, mode: string): string {
  switch (mode) {
    case "upper": return s.toUpperCase();
    case "lower": return s.toLowerCase();
    case "proper": return s.toLowerCase().replace(/(^|[^\p{L}\p{N}'])(\p{L})/gu, (_m, a, b) => a + b.toUpperCase());
    case "properBlend": return s.replace(/(^|[^\p{L}\p{N}'])(\p{L})/gu, (_m, a, b) => a + b.toUpperCase());
    case "sentence": return s.toLowerCase().replace(/(^\s*|[.!?]\s+)(\p{L})/gu, (_m, a, b) => a + b.toUpperCase());
    case "sentenceBlend": return s.replace(/(^\s*|[.!?]\s+)(\p{L})/gu, (_m, a, b) => a + b.toUpperCase());
    case "invert": return [...s].map((c) => (c === c.toUpperCase() ? c.toLowerCase() : c.toUpperCase())).join("");
    case "random": return [...s].map((c) => (Math.random() < 0.5 ? c.toLowerCase() : c.toUpperCase())).join("");
  }
  return s;
}

function shuffle<T>(a: T[]): T[] {
  for (let i = a.length - 1; i > 0; i--) {
    const j = Math.floor(Math.random() * (i + 1));
    [a[i], a[j]] = [a[j], a[i]];
  }
  return a;
}

const num = (s: string, int: boolean) => {
  const m = int ? /-?\d+/.exec(s) : /-?\d+(?:[.,]\d+)?(?:e[+-]?\d+)?/i.exec(s);
  return m ? parseFloat(m[0].replace(",", ".")) : Number.NaN;
};

export function lineOp(lines: string[], op: string): string[] {
  switch (op) {
    case "line.removeDuplicates": { const seen = new Set<string>(); return lines.filter((l) => (seen.has(l) ? false : (seen.add(l), true))); }
    case "line.removeConsecutiveDuplicates": return lines.filter((l, i) => i === 0 || l !== lines[i - 1]);
    case "line.removeEmpty": return lines.filter((l) => l.length > 0);
    case "line.removeEmptyBlank": return lines.filter((l) => l.trim().length > 0);
    case "line.reverse": return [...lines].reverse();
    case "line.randomize": return shuffle([...lines]);
    case "sort.lexAsc": return [...lines].sort((a, b) => (a < b ? -1 : a > b ? 1 : 0));
    case "sort.lexDesc": return [...lines].sort((a, b) => (a < b ? 1 : a > b ? -1 : 0));
    case "sort.lexIAsc": return [...lines].sort((a, b) => a.localeCompare(b, undefined, { sensitivity: "base" }));
    case "sort.lexIDesc": return [...lines].sort((a, b) => b.localeCompare(a, undefined, { sensitivity: "base" }));
    case "sort.lenAsc": return [...lines].sort((a, b) => a.length - b.length);
    case "sort.lenDesc": return [...lines].sort((a, b) => b.length - a.length);
    case "sort.intAsc": case "sort.intDesc": case "sort.decAsc": case "sort.decDesc": {
      const int = op.startsWith("sort.int");
      const desc = op.endsWith("Desc");
      return [...lines].sort((a, b) => {
        const x = num(a, int), y = num(b, int);
        if (isNaN(x) && isNaN(y)) return 0;
        if (isNaN(x)) return 1;
        if (isNaN(y)) return -1;
        return desc ? y - x : x - y;
      });
    }
    case "blank.trimTrailing": return lines.map((l) => l.replace(/[ \t]+$/, ""));
    case "blank.trimLeading": return lines.map((l) => l.replace(/^[ \t]+/, ""));
    case "blank.trimBoth": return lines.map((l) => l.trim());
  }
  return lines;
}

export function tabsToSpaces(s: string, tab: number): string {
  return s.split("\n").map((line) => {
    let out = "";
    for (const ch of line) {
      if (ch === "\t") out += " ".repeat(tab - (out.length % tab));
      else out += ch;
    }
    return out;
  }).join("\n");
}

export function spacesToTabs(s: string, tab: number, leadingOnly: boolean): string {
  return s.split("\n").map((line) => {
    if (leadingOnly) {
      const m = /^[ \t]*/.exec(line)![0];
      const width = tabsToSpaces(m, tab).length;
      return "\t".repeat(Math.floor(width / tab)) + " ".repeat(width % tab) + line.slice(m.length);
    }
    // All: convert runs of spaces that reach a tab stop.
    const expanded = tabsToSpaces(line, tab);
    let out = "";
    for (let i = 0; i < expanded.length; i += tab) {
      const chunk = expanded.slice(i, i + tab);
      const m = / +$/.exec(chunk);
      if (chunk.length === tab && m && (m[0].length >= 2 || m[0].length === tab)) {
        out += chunk.slice(0, chunk.length - m[0].length) + "\t";
      } else out += chunk;
    }
    return out;
  }).join("\n");
}

// ---------- Plugins: JSON, XML, MIME ----------
function sortKeys(v: any): any {
  if (Array.isArray(v)) return v.map(sortKeys);
  if (v && typeof v === "object") return Object.fromEntries(Object.keys(v).sort().map((k) => [k, sortKeys(v[k])]));
  return v;
}

export function jsonOp(s: string, op: string, indent: number): string {
  const v = JSON.parse(s);
  if (op === "minify") return JSON.stringify(v);
  if (op === "sort") return JSON.stringify(sortKeys(v), null, indent);
  return JSON.stringify(v, null, indent);
}

export function xmlCheck(s: string): string | null {
  const doc = new DOMParser().parseFromString(s, "application/xml");
  const err = doc.querySelector("parsererror");
  return err ? err.textContent || "XML parse error" : null;
}

export function xmlFormat(s: string, indentStr: string): string {
  const err = xmlCheck(s);
  if (err) throw new Error(err);
  const tokens = s.replace(/>\s*</g, "><").replace(/(<[^>]+>)/g, "\n$1\n").split("\n").map((t) => t.trim()).filter(Boolean);
  let depth = 0;
  const out: string[] = [];
  for (let i = 0; i < tokens.length; i++) {
    const t = tokens[i];
    if (/^<\//.test(t)) {
      depth = Math.max(0, depth - 1);
      // Collapse <a>text</a>
      if (out.length >= 2 && !/^</.test(out[out.length - 1].trim()) && /^<[^/!?][^>]*[^/]>$|^<[^/!?]>$/.test(out[out.length - 2].trim())) {
        const text = out.pop()!.trim();
        out[out.length - 1] = out[out.length - 1] + text + t;
        continue;
      }
      out.push(indentStr.repeat(depth) + t);
    } else if (/^<[^!?][^>]*[^/]>$|^<[a-zA-Z]>$/.test(t)) {
      out.push(indentStr.repeat(depth) + t);
      depth++;
    } else {
      out.push(indentStr.repeat(depth) + t);
    }
  }
  return out.join("\n");
}

export function xmlMinify(s: string): string {
  return s.replace(/>\s+</g, "><").trim();
}

export function mimeOp(s: string, op: string): string {
  switch (op) {
    case "plugin.b64enc": return btoa(String.fromCharCode(...new TextEncoder().encode(s)));
    case "plugin.b64dec": return new TextDecoder().decode(Uint8Array.from(atob(s.replace(/\s+/g, "")), (c) => c.charCodeAt(0)));
    case "plugin.urlenc": return encodeURIComponent(s);
    case "plugin.urldec": return decodeURIComponent(s.replace(/\+/g, " "));
    case "plugin.htmlenc": return s.replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]!)).replace(/[\u00a0-\uffff]/g, (c) => `&#${c.charCodeAt(0)};`);
    case "plugin.htmldec": { const t = document.createElement("textarea"); t.innerHTML = s; return t.value; }
    case "plugin.hexenc": return [...new TextEncoder().encode(s)].map((b) => b.toString(16).padStart(2, "0")).join(" ");
    case "plugin.hexdec": { const hex = s.replace(/[^0-9a-f]/gi, ""); const bytes = new Uint8Array(hex.length / 2); for (let i = 0; i < bytes.length; i++) bytes[i] = parseInt(hex.substr(i * 2, 2), 16); return new TextDecoder().decode(bytes); }
  }
  return s;
}

// ---------- Column Editor number sequence ----------
export function numberSequence(count: number, initial: number, step: number, repeat: number, leading: "none" | "zeros" | "spaces", base: number): string[] {
  const vals: string[] = [];
  let cur = initial, rep = 0;
  for (let i = 0; i < count; i++) {
    vals.push(cur.toString(base).toUpperCase());
    rep++;
    if (rep >= Math.max(1, repeat)) { rep = 0; cur += step; }
  }
  const w = Math.max(...vals.map((v) => v.length));
  return vals.map((v) => (leading === "zeros" ? v.padStart(w, "0") : leading === "spaces" ? v.padStart(w, " ") : v));
}

export function textSummary(s: string, bytes: number) {
  const words = (s.match(/[\p{L}\p{N}_]+/gu) || []).length;
  const lines = s.split("\n").length;
  const nonEmpty = s.split("\n").filter((l) => l.trim()).length;
  const charsNoBlanks = s.replace(/\s/g, "").length;
  return { chars: [...s].length, charsNoBlanks, words, lines, nonEmpty, bytes };
}
