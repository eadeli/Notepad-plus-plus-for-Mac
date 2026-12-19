import { LanguageDescription, LanguageSupport, StreamLanguage, StringStream } from "@codemirror/language";
import { languages as cmLanguages } from "@codemirror/language-data";
import { Extension } from "@codemirror/state";

export interface UDL {
  name: string;
  extensions: string;          // "foo bar"
  ignoreCase: boolean;
  keywords: string[];          // 4 groups, space separated words
  lineComment: string;
  blockOpen: string;
  blockClose: string;
  stringDelims: string;        // e.g. "\" '"
  operators: string;           // e.g. "+ - * / = < >"
  numbers: boolean;
  foldOpen?: string;
  foldClose?: string;
}

export const NORMAL_TEXT = "Normal Text";

export function allLanguageNames(udls: UDL[]): string[] {
  return [NORMAL_TEXT, ...cmLanguages.map((l) => l.name).sort((a, b) => a.localeCompare(b)), ...udls.map((u) => "udl:" + u.name)];
}

export function detectLanguage(fileName: string, udls: UDL[], firstLine = ""): string {
  const lower = fileName.toLowerCase();
  const ext = lower.includes(".") ? lower.split(".").pop()! : "";
  for (const u of udls) if (u.extensions.split(/\s+/).filter(Boolean).map((e) => e.replace(/^\./, "").toLowerCase()).includes(ext)) return "udl:" + u.name;
  const d = LanguageDescription.matchFilename(cmLanguages, fileName);
  if (d) return d.name;
  // Shebang detection
  if (firstLine.startsWith("#!")) {
    if (/python/.test(firstLine)) return "Python";
    if (/(ba|z)?sh\b/.test(firstLine)) return "Shell";
    if (/node/.test(firstLine)) return "JavaScript";
    if (/ruby/.test(firstLine)) return "Ruby";
    if (/perl/.test(firstLine)) return "Perl";
  }
  if (firstLine.startsWith("<?xml")) return "XML";
  if (/^<!doctype html/i.test(firstLine) || /^<html/i.test(firstLine)) return "HTML";
  return NORMAL_TEXT;
}

const cache = new Map<string, Extension>();

export async function loadLanguage(name: string, udls: UDL[]): Promise<Extension> {
  if (name === NORMAL_TEXT) return [];
  if (name.startsWith("udl:")) {
    const u = udls.find((x) => "udl:" + x.name === name);
    return u ? udlLanguage(u) : [];
  }
  if (cache.has(name)) return cache.get(name)!;
  const d = cmLanguages.find((l) => l.name === name);
  if (!d) return [];
  try {
    const support: LanguageSupport = await d.load();
    cache.set(name, support);
    return support;
  } catch {
    return [];
  }
}

export function languageExtensionsFor(name: string): string[] {
  const d = cmLanguages.find((l) => l.name === name);
  return d ? [...d.extensions] : [];
}

function udlLanguage(u: UDL): Extension {
  const groups = u.keywords.map((g) => new Set(g.split(/\s+/).filter(Boolean).map((w) => (u.ignoreCase ? w.toLowerCase() : w))));
  const groupTags = ["keyword", "typeName", "atom", "variableName.special"];
  const delims = u.stringDelims.split(/\s+/).filter(Boolean);
  const ops = u.operators.split(/\s+/).filter(Boolean).sort((a, b) => b.length - a.length);
  const lang = StreamLanguage.define<{ inBlock: boolean; inString: string | null }>({
    name: u.name,
    startState: () => ({ inBlock: false, inString: null }),
    token(stream: StringStream, state) {
      if (state.inBlock) {
        if (u.blockClose && stream.skipTo(u.blockClose)) { stream.match(u.blockClose); state.inBlock = false; }
        else stream.skipToEnd();
        return "comment";
      }
      if (state.inString) {
        while (!stream.eol()) {
          const ch = stream.next();
          if (ch === "\\") { stream.next(); continue; }
          if (ch === state.inString) { state.inString = null; break; }
        }
        return "string";
      }
      if (stream.eatSpace()) return null;
      if (u.lineComment && stream.match(u.lineComment)) { stream.skipToEnd(); return "comment"; }
      if (u.blockOpen && stream.match(u.blockOpen)) { state.inBlock = true; return "comment"; }
      for (const d of delims) if (stream.match(d)) { state.inString = d; return "string"; }
      if (u.numbers && stream.match(/^(0x[0-9a-f]+|\d+(\.\d+)?(e[+-]?\d+)?)/i)) return "number";
      for (const o of ops) if (stream.match(o)) return "operator";
      if (stream.match(/^[\w$]+/)) {
        const w = u.ignoreCase ? stream.current().toLowerCase() : stream.current();
        for (let i = 0; i < groups.length; i++) if (groups[i].has(w)) return groupTags[i];
        return null;
      }
      stream.next();
      return null;
    },
    languageData: {
      commentTokens: { line: u.lineComment || undefined, block: u.blockOpen && u.blockClose ? { open: u.blockOpen, close: u.blockClose } : undefined },
    },
    tokenTable: {},
  });
  return new LanguageSupport(lang);
}

// ---------- Function List ----------
// Regex-based like Notepad++'s functionList parsers.
const FN_PATTERNS: Record<string, RegExp[]> = {
  JavaScript: [/^\s*(?:export\s+)?(?:default\s+)?(?:async\s+)?function\s*\*?\s*([A-Za-z_$][\w$]*)/, /^\s*(?:export\s+)?(?:default\s+)?class\s+([A-Za-z_$][\w$]*)/, /^\s*(?:export\s+)?(?:const|let|var)\s+([A-Za-z_$][\w$]*)\s*=\s*(?:async\s*)?(?:function|\([^)]*\)\s*=>|[A-Za-z_$][\w$]*\s*=>)/, /^\s+(?:static\s+)?(?:async\s+)?(?:get\s+|set\s+)?([A-Za-z_$][\w$]*)\s*\([^)]*\)\s*\{/],
  Python: [/^\s*(?:async\s+)?def\s+([A-Za-z_]\w*)/, /^\s*class\s+([A-Za-z_]\w*)/],
  C: [/^[A-Za-z_][\w\s\*&:<>,]*?\b([A-Za-z_~][\w:~]*)\s*\([^;]*\)\s*(?:const\s*)?\{?\s*$/],
  Java: [/^\s*(?:public|private|protected|static|final|abstract|synchronized|\s)*[\w<>\[\],\s]+\s+([A-Za-z_]\w*)\s*\([^;]*\)\s*(?:throws [\w.,\s]+)?\{?\s*$/, /^\s*(?:public|private|protected|abstract|final|static|\s)*(?:class|interface|enum|record)\s+([A-Za-z_]\w*)/],
  Go: [/^func\s+(?:\([^)]*\)\s*)?([A-Za-z_]\w*)/, /^type\s+([A-Za-z_]\w*)\s+(?:struct|interface)/],
  Rust: [/^\s*(?:pub(?:\([^)]*\))?\s+)?(?:async\s+)?(?:unsafe\s+)?fn\s+([A-Za-z_]\w*)/, /^\s*(?:pub\s+)?(?:struct|enum|trait|impl)\s+([A-Za-z_][\w<>]*)/],
  Ruby: [/^\s*def\s+([\w.?!]+)/, /^\s*(?:class|module)\s+([A-Z][\w:]*)/],
  PHP: [/^\s*(?:public|private|protected|static|abstract|final|\s)*function\s+&?([A-Za-z_]\w*)/, /^\s*(?:abstract\s+|final\s+)?class\s+([A-Za-z_]\w*)/],
  Shell: [/^\s*(?:function\s+)?([A-Za-z_][\w-]*)\s*\(\)\s*\{?/, /^\s*function\s+([A-Za-z_][\w-]*)/],
  Markdown: [/^(#{1,6}\s+.+)$/],
  "C#": [/^\s*(?:public|private|protected|internal|static|virtual|override|async|sealed|abstract|\s)*[\w<>\[\],?\s]+\s+([A-Za-z_]\w*)\s*\([^;]*\)\s*\{?\s*$/, /^\s*(?:public|private|internal|static|sealed|abstract|partial|\s)*(?:class|interface|struct|enum|record)\s+([A-Za-z_]\w*)/],
  Swift: [/^\s*(?:public |private |internal |fileprivate |open |static |override |@\w+ )*func\s+([A-Za-z_]\w*)/, /^\s*(?:public |private |final )*(?:class|struct|enum|protocol|extension)\s+([A-Za-z_]\w*)/],
  Kotlin: [/^\s*(?:\w+\s+)*fun\s+(?:<[^>]*>\s*)?([A-Za-z_][\w.]*)/, /^\s*(?:\w+\s+)*(?:class|object|interface)\s+([A-Za-z_]\w*)/],
  Lua: [/^\s*(?:local\s+)?function\s+([\w.:]+)/],
  Perl: [/^\s*sub\s+([A-Za-z_]\w*)/],
  SQL: [/^\s*create\s+(?:or\s+replace\s+)?(?:function|procedure|view|table)\s+([\w.\[\]"]+)/i],
  CSS: [/^\s*([^{}@\/][^{}]*?)\s*\{/],
};
FN_PATTERNS.TypeScript = FN_PATTERNS.JavaScript.concat([/^\s*(?:export\s+)?(?:interface|type|enum)\s+([A-Za-z_$][\w$]*)/]);
FN_PATTERNS.JSX = FN_PATTERNS.JavaScript;
FN_PATTERNS.TSX = FN_PATTERNS.TypeScript;
FN_PATTERNS["C++"] = FN_PATTERNS.C.concat([/^\s*(?:class|struct|namespace)\s+([A-Za-z_]\w*)/]);
FN_PATTERNS["Objective-C"] = FN_PATTERNS.C.concat([/^[-+]\s*\([^)]*\)\s*(\w+)/]);
FN_PATTERNS.SCSS = FN_PATTERNS.CSS;
FN_PATTERNS.Less = FN_PATTERNS.CSS;

const KEYWORDS_NOT_FN = new Set(["if", "for", "while", "switch", "catch", "return", "else", "do", "sizeof", "new", "elif", "with"]);

export function functionList(lang: string, text: string): { name: string; line: number }[] {
  const pats = FN_PATTERNS[lang];
  if (!pats) return [];
  const out: { name: string; line: number }[] = [];
  const lines = text.split("\n");
  let inFence = false;
  for (let i = 0; i < lines.length && out.length < 5000; i++) {
    const line = lines[i];
    if (lang === "Markdown" && line.startsWith("```")) inFence = !inFence;
    if (inFence) continue;
    for (const re of pats) {
      const m = re.exec(line);
      if (m && m[1] && !KEYWORDS_NOT_FN.has(m[1])) { out.push({ name: m[1].trim(), line: i + 1 }); break; }
    }
  }
  return out;
}
