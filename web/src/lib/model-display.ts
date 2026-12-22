// A model id the way people read it (#26534, docs/web/web.md "Model names"): "seed-ultrafast[1m]" is "Seed Ultrafast",
// "claude-opus-5-5" is "Opus 5.5", "passthrough/<route>/gpt-6.2-sol" is "GPT-6.2 Sol". Where a model runs (a gateway's
// route, Bedrock's region and vendor, Vertex's "@date", a snapshot's date stamp) and its context window ("[1m]") are not
// part of its name; a name with capitals of its own ("GLM-4.6") is kept as written. The hub's twin is
// server/internal/modelname; both are pinned by spec/fixtures/model-names/names.json. Display only: requests always
// carry the raw id. First-screen code (the composer's pill): keep it small.

/** `id` as people read it; "" for an empty id or a placeholder such as "<synthetic>". A name a confirmation or a list
 *  gave instead of an id ("`Opus 5.5`", "seed Lite") is read the same way, without its wrapping (cleanModelRef). */
export function modelDisplayName(id: string | undefined): string {
  const s = cleanModelRef(id);
  if (!s || placeholder(s)) return "";
  const base = core(s);
  if (!base) {
    const t = s.replace(/^\/+|\/+$/g, "");
    return t && t !== s ? modelDisplayName(t) : "";
  }
  const named = claude(base) ?? gpt(base);
  if (named) return named;
  // a name, not an id (ids have no spaces): its lower-case words as a name's ("seed Lite" → "Seed Lite")
  if (/\s/.test(base)) return base.split(/\s+/).map((w) => (/^[a-z0-9.]+$/.test(w) ? word(w) : w)).join(" ");
  if (base.toLowerCase() !== base) return base;
  return joinVersionDashes(base).split(/[-_:]+/).filter(Boolean).map(word).join(" ");
}

/** The context window a trailing size marker names, in capitals ("[1m]" → "1M", a name's "(1M context)" → "1M"); ""
 *  when the id has none. */
export function modelContextSize(id: string | undefined): string {
  return cutWindow(cleanModelRef(id))[1];
}

/** A model as a confirmation or a list wrote it, without what wraps it: terminal styling, Markdown code or bold marks
 *  and quotes around it, and what Claude Code says after it ("`Opus 5.5` and saved as your default for new sessions").
 *  A plain id comes back trimmed. */
export function cleanModelRef(id: string | undefined): string {
  // eslint-disable-next-line no-control-regex
  let s = (id ?? "").replace(/\x1b\[[\d;]*[@-~]/g, "");
  const saved = s.toLowerCase().indexOf(" and saved as ");
  if (saved > 0) s = s.slice(0, saved);
  for (;;) {
    const t = s.trim().replace(/^[`*"']+|[`*"']+$/g, "").trim();
    if (t === s) return s;
    s = t;
  }
}

/** Whether `answered` (what the transcript or gateway reports wrote a reply) is the model `picked`: the same model once
 *  where it runs, its window and its snapshot date are left out, in any case and with any separators ("seed Lite" for
 *  "seed-lite"), by id or by the name an id reads as ("Opus 5.5" for "claude-opus-5-5"), a Claude tier alias and that
 *  tier's model, or a gateway's longer spelling of the same model. Each side is read without its wrapping first
 *  (cleanModelRef). false when either names no model. */
export function sameModelId(picked: string | undefined, answered: string | undefined): boolean {
  const p = key(picked);
  const a = key(answered);
  if (!p || !a) return false;
  const n = named(picked);
  return p === a || tierOf(p, a) || tierOf(a, p) || (Boolean(n) && n === named(answered)) || longer(p, a) || longer(a, p);
}

function key(id: string | undefined): string {
  const s = cleanModelRef(id);
  return !s || placeholder(s) ? "" : joinVersionDashes(joined(core(s).toLowerCase(), /[\s_]+/));
}

const named = (id: string | undefined) => joined(modelDisplayName(id).toLowerCase(), /[\s_-]+/);

const joined = (s: string, seps: RegExp) => s.split(seps).filter(Boolean).join("-");

/** Join maximal runs of short numeric hyphen segments as dotted versions ("5-4" → "5.4"). A run stays hyphenated
 *  when a segment is too long or has a leading zero (a snapshot date like "2024-11-20" or "08-06"). Display and
 *  comparison only; request ids keep their raw hyphens. */
export function joinVersionDashes(s: string): string {
  const parts = s.split("-");
  const short = (p: string) => /^[0-9]$/.test(p) || /^[1-9][0-9]$/.test(p);
  const chunks: string[] = [];
  for (let i = 0; i < parts.length; ) {
    if (!/^[0-9]+$/.test(parts[i])) {
      chunks.push(parts[i]);
      i += 1;
      continue;
    }
    let j = i;
    while (j + 1 < parts.length && /^[0-9]+$/.test(parts[j + 1])) j += 1;
    const run = parts.slice(i, j + 1);
    chunks.push(run.length >= 2 && run.every(short) ? run.join(".") : run.join("-"));
    i = j + 1;
  }
  return chunks.join("-");
}

/** A six-digit YYMMDD stamp is a snapshot date only when it is a real 2020-2099 calendar date. */
function isValidSixDigitDate(d: string): boolean {
  if (!/^[0-9]{6}$/.test(d)) return false;
  const yy = Number(d.slice(0, 2));
  const mm = Number(d.slice(2, 4));
  const dd = Number(d.slice(4, 6));
  if (yy < 20 || yy > 99 || mm < 1 || mm > 12 || dd < 1) return false;
  const days = [31, yy % 4 === 0 ? 29 : 28, 31, 30, 31, 30, 31, 31, 30, 31, 30, 31][mm - 1];
  return dd <= days;
}

/** Drop a trailing "-YYYYMMDD" / "-YYYYMMDD-N", or a calendar-valid "-YYMMDD" / "-YYMMDD-N" (N 1-2 digits),
 *  when something non-empty precedes the date's dash. Numeric ids that fail the calendar check stay. */
export function cutSnapshotDate(s: string): string {
  const dash = s.lastIndexOf("-");
  if (dash <= 0) return s;
  const tail = s.slice(dash + 1);
  if (/^[0-9]{1,2}$/.test(tail)) {
    const prev = s.lastIndexOf("-", dash - 1);
    if (prev > 0) {
      const date = s.slice(prev + 1, dash);
      if (/^[0-9]{8}$/.test(date) || (/^[0-9]{6}$/.test(date) && isValidSixDigitDate(date))) return s.slice(0, prev);
    }
  }
  if (/^[0-9]{8}$/.test(tail)) return s.slice(0, dash);
  if (/^[0-9]{6}$/.test(tail) && isValidSixDigitDate(tail)) return s.slice(0, dash);
  return s;
}

function core(id: string): string {
  let s = cutWindow(id)[0];
  s = s.slice(s.lastIndexOf("/") + 1);
  if (s.startsWith("~")) s = s.slice(1);
  const at = s.toLowerCase().indexOf("anthropic.");
  if (at === 0 || (at > 1 && at <= 9 && s[at - 1] === "." && /^[a-z]+$/i.test(s.slice(0, at - 1)))) s = s.slice(at + "anthropic.".length);
  const vertex = s.lastIndexOf("@");
  if (vertex > 0) s = s.slice(0, vertex);
  s = s.replace(/-v\d+:\d+$/, "");
  return cutSnapshotDate(s);
}

function cutWindow(s: string): [string, string] {
  const m = /^(.+?)\s*(?:\[(\d+(?:\.\d+)?)([km])\]|\(\s*(\d+(?:\.\d+)?)([km])\s+context\s*\))$/i.exec(s);
  return m ? [m[1].trim(), (m[2] ?? m[4]) + (m[3] ?? m[5]).toUpperCase()] : [s, ""];
}

const TIERS = new Set(["opus", "sonnet", "haiku", "fable"]);
const cap = (s: string) => (s ? s[0].toUpperCase() + s.slice(1) : s);

function claude(s: string): string | undefined {
  const l = s.toLowerCase();
  if (TIERS.has(l)) return cap(l);
  if (!l.startsWith("claude-")) return undefined;
  const parts = l.slice("claude-".length).split("-");
  // A version part may be hyphen segments ("5-5") or a dotted group ("5.5"); every dot sub-part is 1-2 digits.
  const versionPart = (p: string) => p.length > 0 && p.split(".").every((sub) => /^\d{1,2}$/.test(sub));
  const versions = (xs: string[]) => xs.every(versionPart);
  if (TIERS.has(parts[0]) && versions(parts.slice(1))) return [cap(parts[0]), parts.slice(1).join(".")].filter(Boolean).join(" ");
  const last = parts[parts.length - 1];
  if (parts.length > 1 && TIERS.has(last) && versions(parts.slice(0, -1))) return `${cap(last)} ${parts.slice(0, -1).join(".")}`;
  return undefined;
}

function gpt(s: string): string | undefined {
  const l = s.toLowerCase();
  if (!l.startsWith("gpt-")) return undefined;
  const parts = joinVersionDashes(l.slice(4)).split("-");
  if (!parts.length || parts.some((p) => !p)) return undefined;
  return `GPT-${parts.map((p, i) => (i ? cap(p) : p)).join(" ")}`;
}

const BRANDS: Record<string, string> = { deepseek: "DeepSeek", minimax: "MiniMax", openai: "OpenAI" };

function word(w: string): string {
  if (BRANDS[w]) return BRANDS[w];
  if (/^\d[\d.]*$/.test(w) || /^o\d+$/.test(w)) return w;
  if (w.length <= 4 && /^[a-z]+$/.test(w) && !/[aeiouy]/.test(w)) return w.toUpperCase();
  if (/^\d+[bkm]$/.test(w)) return w.toUpperCase();
  return cap(w);
}

function tierOf(tier: string, model: string): boolean {
  return TIERS.has(tier) && Boolean(claude(model)?.toLowerCase().startsWith(tier));
}

const longer = (long: string, short: string) => short.includes("-") && long.endsWith(`-${short}`);

const placeholder = (s: string) => s.startsWith("<") && s.endsWith(">");

const QUALIFIER = /^(.*?)\s*[(（[]([^()（）[\]]*)[)）\]]\s*$/u;
const SIZE = /^(\d+(?:\.\d+)?)\s*([km])(?:\s*(?:context|ctx|tokens?|上下文|コンテキスト))?$/iu;

/** A name a list gives, without a trailing context-window qualifier ("Opus 5.5 (1M context)", "Opus [1m]" → "Opus 5.5",
 *  "Opus"), and the size it named ("1M"; "" when it named none). Another qualifier ("Default (recommended)") stays. */
export function withoutContextQualifier(name: string): [string, string] {
  const m = QUALIFIER.exec(name);
  const size = m && m[1].trim() ? SIZE.exec(m[2].trim()) : null;
  return size ? [m![1].trim(), `${size[1]}${size[2].toUpperCase()}`] : [name, ""];
}
