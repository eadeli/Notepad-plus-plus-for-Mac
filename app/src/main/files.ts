import * as fs from "node:fs";
import * as path from "node:path";
import * as iconv from "iconv-lite";
import * as chardet from "chardet";
import { buildRegex, expandReplacement, findAll, globFilters, SearchOptions } from "../shared/search";

export interface ReadResult {
  path: string;
  text: string;
  encoding: string;
  eol: "crlf" | "lf" | "cr";
  size: number;
  mtime: number;
  readOnly: boolean;
}

export function detectEol(text: string): "crlf" | "lf" | "cr" {
  let crlf = 0, lf = 0, cr = 0;
  const n = Math.min(text.length, 1_000_000);
  for (let i = 0; i < n; i++) {
    const c = text.charCodeAt(i);
    if (c === 13) { if (text.charCodeAt(i + 1) === 10) { crlf++; i++; } else cr++; }
    else if (c === 10) lf++;
  }
  if (crlf >= lf && crlf >= cr && crlf > 0) return "crlf";
  if (cr > lf) return "cr";
  return "lf";
}

export function decodeBuffer(buf: Buffer, forced?: string): { text: string; encoding: string } {
  if (forced) {
    if (forced === "utf-8-bom") return { text: iconv.decode(stripBom(buf, [0xef, 0xbb, 0xbf]), "utf-8"), encoding: forced };
    if (forced === "utf-16le") return { text: iconv.decode(stripBom(buf, [0xff, 0xfe]), "utf-16le"), encoding: forced };
    if (forced === "utf-16be") return { text: iconv.decode(stripBom(buf, [0xfe, 0xff]), "utf-16be"), encoding: forced };
    return { text: iconv.decode(buf, forced), encoding: forced };
  }
  if (buf[0] === 0xef && buf[1] === 0xbb && buf[2] === 0xbf) return { text: iconv.decode(buf.subarray(3), "utf-8"), encoding: "utf-8-bom" };
  if (buf[0] === 0xff && buf[1] === 0xfe) return { text: iconv.decode(buf.subarray(2), "utf-16le"), encoding: "utf-16le" };
  if (buf[0] === 0xfe && buf[1] === 0xff) return { text: iconv.decode(buf.subarray(2), "utf-16be"), encoding: "utf-16be" };
  // Valid UTF-8 (including plain ASCII) wins; otherwise ask chardet.
  const asUtf8 = buf.toString("utf-8");
  if (!asUtf8.includes("\uFFFD")) return { text: asUtf8, encoding: "utf-8" };
  let guess = (chardet.detect(buf) || "windows-1252").toString();
  if (/^ISO-8859-1$/i.test(guess)) guess = "windows-1252";
  if (!iconv.encodingExists(guess)) guess = "windows-1252";
  return { text: iconv.decode(buf, guess), encoding: guess };
}

function stripBom(buf: Buffer, bom: number[]): Buffer {
  return bom.every((b, i) => buf[i] === b) ? buf.subarray(bom.length) : buf;
}

export function encodeText(text: string, encoding: string): Buffer {
  switch (encoding) {
    case "utf-8": return Buffer.from(text, "utf-8");
    case "utf-8-bom": return Buffer.concat([Buffer.from([0xef, 0xbb, 0xbf]), Buffer.from(text, "utf-8")]);
    case "utf-16le": return Buffer.concat([Buffer.from([0xff, 0xfe]), iconv.encode(text, "utf-16le")]);
    case "utf-16be": return Buffer.concat([Buffer.from([0xfe, 0xff]), iconv.encode(text, "utf-16be")]);
    default: return iconv.encode(text, iconv.encodingExists(encoding) ? encoding : "windows-1252");
  }
}

export async function readFile(p: string, forced?: string): Promise<ReadResult> {
  const buf = await fs.promises.readFile(p);
  const st = await fs.promises.stat(p);
  const { text, encoding } = decodeBuffer(buf, forced);
  let readOnly = false;
  try { await fs.promises.access(p, fs.constants.W_OK); } catch { readOnly = true; }
  return { path: p, text, encoding, eol: detectEol(text), size: st.size, mtime: st.mtimeMs, readOnly };
}

export async function writeFile(p: string, text: string, encoding: string): Promise<{ mtime: number; size: number }> {
  const buf = encodeText(text, encoding);
  await fs.promises.writeFile(p, buf);
  const st = await fs.promises.stat(p);
  return { mtime: st.mtimeMs, size: st.size };
}

export async function listDir(dir: string, showHidden = false) {
  const entries = await fs.promises.readdir(dir, { withFileTypes: true });
  return entries
    .filter((e) => showHidden || !e.name.startsWith("."))
    .map((e) => ({ name: e.name, path: path.join(dir, e.name), dir: e.isDirectory() }))
    .sort((a, b) => (a.dir === b.dir ? a.name.localeCompare(b.name, undefined, { numeric: true }) : a.dir ? -1 : 1));
}

export interface FifOptions extends SearchOptions {
  dir: string;
  filters: string;
  subfolders: boolean;
  hidden: boolean;
  replace?: string;
}

export interface FifHit { path: string; line: number; col: number; length: number; text: string; }

const SKIP_DIRS = new Set(["node_modules", ".git", ".svn", ".hg", "__pycache__", ".DS_Store"]);

async function* walk(dir: string, o: FifOptions): AsyncGenerator<string> {
  let entries: fs.Dirent[];
  try { entries = await fs.promises.readdir(dir, { withFileTypes: true }); } catch { return; }
  const { include, exclude } = globFilters(o.filters || "*.*");
  for (const e of entries) {
    if (!o.hidden && e.name.startsWith(".")) continue;
    const full = path.join(dir, e.name);
    if (e.isDirectory()) {
      if (o.subfolders && !SKIP_DIRS.has(e.name)) yield* walk(full, o);
    } else if (e.isFile()) {
      const nameOk = include.some((r) => r.test(e.name));
      if (nameOk && !exclude.some((r) => r.test(e.name))) yield full;
    }
  }
}

function looksBinary(buf: Buffer): boolean {
  const n = Math.min(buf.length, 8000);
  for (let i = 0; i < n; i++) if (buf[i] === 0) return true;
  return false;
}

export async function findInFiles(o: FifOptions, onProgress?: (n: number) => void) {
  const re = buildRegex(o);
  const hits: FifHit[] = [];
  let filesSearched = 0, filesMatched = 0, replaced = 0;
  for await (const file of walk(o.dir, o)) {
    filesSearched++;
    if (filesSearched % 50 === 0) onProgress?.(filesSearched);
    let buf: Buffer;
    try {
      const st = await fs.promises.stat(file);
      if (st.size > 50 * 1024 * 1024) continue;
      buf = await fs.promises.readFile(file);
    } catch { continue; }
    if (looksBinary(buf)) continue;
    const { text, encoding } = decodeBuffer(buf);
    const matches = findAll(text, re, 5000);
    if (!matches.length) continue;
    filesMatched++;
    if (o.replace !== undefined) {
      const out = text.replace(re, expandReplacement(o, o.replace));
      await fs.promises.writeFile(file, encodeText(out, encoding));
      replaced += matches.length;
    }
    // Line index for this file
    const lineStarts = [0];
    for (let i = 0; i < text.length; i++) if (text.charCodeAt(i) === 10) lineStarts.push(i + 1);
    let li = 0;
    for (const m of matches) {
      while (li + 1 < lineStarts.length && lineStarts[li + 1] <= m.from) li++;
      const start = lineStarts[li];
      const end = li + 1 < lineStarts.length ? lineStarts[li + 1] - 1 : text.length;
      hits.push({ path: file, line: li + 1, col: m.from - start, length: m.to - m.from, text: text.slice(start, end).replace(/\r$/, "").slice(0, 500) });
      if (hits.length > 20000) break;
    }
    if (hits.length > 20000) break;
  }
  return { hits, filesSearched, filesMatched, replaced };
}
