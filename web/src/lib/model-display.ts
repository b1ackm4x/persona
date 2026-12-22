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
  return joinVersion(base).split(/[-_:]+/).filter(Boolean).map(word).join(" ");
}

/** The context window a trailing size marker names, in capitals ("[1m]" → "1M", a name's "(1M context)" → "1M"); ""
 *  when the id has none. */
export const modelContextSize = (id: string | undefined): string => cutWindow(cleanModelRef(id))[1];

/** A model as a confirmation or a list wrote it, without what wraps it: terminal styling, Markdown code or bold marks
 *  and quotes around it, and what Claude Code says after it ("`Opus 5.5` and saved as your default for new sessions").
 *  A plain id comes back trimmed. */
export function cleanModelRef(id: string | undefined): string {
  // eslint-disable-next-line no-control-regex
  let s = (id ?? "").replace(/\x1b\[[\d;]*[@-~]/g, "");
  const saved = s.toLowerCase().indexOf(" and saved as ");
  if (saved > 0) s = s.slice(0, saved);
  return s.replace(/^[\s`*"']+|[\s`*"']+$/g, "");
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
  return !s || placeholder(s) ? "" : joinVersion(joined(core(s).toLowerCase(), /[\s_]+/));
}

const named = (id: string | undefined) => joined(modelDisplayName(id).toLowerCase(), /[\s_-]+/);

const joined = (s: string, seps: RegExp) => s.split(seps).filter(Boolean).join("-");

/** Join maximal runs of short numeric hyphen segments as dotted versions ("5-4" → "5.4"). A run stays hyphenated
 *  when a segment is too long or has a leading zero (a snapshot date like "2024-11-20" or "08-06"). Display and
 *  comparison only; request ids keep their raw hyphens. */
const joinVersion = (s: string) =>
  s.replace(/(^|-)\d+(?:-\d+)+(?=-|$)/g, (m, h: string) => {
    const xs = m.slice(h.length).split("-");
    return h + xs.join(xs.every((p) => /^(?:0|[1-9]\d?)$/.test(p)) ? "." : "-");
  });

/** A six-digit YYMMDD stamp is a real 2020-2099 Gregorian date (arithmetic month lengths; 2020-2099 leap on %4). */
const okDate6 = (d: string) => {
  const y = +d.slice(0, 2), m = +d.slice(2, 4), day = +d.slice(4);
  return y >= 20 && m >= 1 && m <= 12 && day >= 1 && day <= (m === 2 ? (y % 4 ? 28 : 29) : 30 + ((m + (m >> 3)) & 1));
};

/** Drop the gateway route (last "/"-segment), an optional leading "~", Bedrock's "<region>.anthropic." prefix, a
 *  trailing Vertex "@<date>" (or a leading "@" for bare ids), the Bedrock "-vN:M" suffix and a trailing snapshot date
 *  "-YYYYMMDD[-N]" / "-YYMMDD[-N]" (calendar-valid for six digits). With `dropTilde` (the display core) a leading "@"
 *  stays put; the bare-id path strips it too and restores the raw id when nothing remains. */
export const stripModelRouteAndDate = (s: string, dropTilde?: boolean): string => {
  s = s.slice(s.lastIndexOf("/") + 1);
  if (dropTilde && s.startsWith("~")) s = s.slice(1);
  s = s.replace(/^(?:[a-z]{1,8}\.)?anthropic\./i, "");
  const v = s.lastIndexOf("@");
  if (v > 0 || (!dropTilde && v === 0)) s = s.slice(0, v);
  return s
    .replace(/-v\d+:\d+$/i, "")
    .replace(/-(\d{8}|\d{6})(?:-\d{1,2})?$/, (m, d: string, i: number) => (i > 0 && (d.length === 8 || okDate6(d)) ? "" : m));
};

const core = (id: string) => stripModelRouteAndDate(cutWindow(id)[0], true);

function cutWindow(s: string): [string, string] {
  const m = /^(.+?)\s*(?:\[(\d+(?:\.\d+)?)([km])\]|\(\s*(\d+(?:\.\d+)?)([km])\s+context\s*\))$/i.exec(s);
  return m ? [m[1].trim(), (m[2] ?? m[4]) + (m[3] ?? m[5]).toUpperCase()] : [s, ""];
}

const TIERS = new Set(["opus", "sonnet", "haiku", "fable"]);
const cap = (s: string) => (s ? s[0].toUpperCase() + s.slice(1) : s);

/** "claude-<tier>-<version>" or "claude-<version>-<tier>" → "Tier v.v"; versions take hyphen or dot 1-2 digit parts. */
const claude = (s: string): string | undefined => {
  const l = s.toLowerCase();
  if (TIERS.has(l)) return cap(l);
  if (!l.startsWith("claude-")) return undefined;
  const p = l.slice("claude-".length).split("-");
  const tier = TIERS.has(p[0]) ? p.shift() : p.pop();
  if (!tier || !TIERS.has(tier) || !p.every((x) => /^\d{1,2}(?:\.\d{1,2})*$/.test(x))) return undefined;
  return `${cap(tier)} ${p.join(".")}`.trim();
};

function gpt(s: string): string | undefined {
  const l = s.toLowerCase();
  if (!l.startsWith("gpt-")) return undefined;
  const parts = joinVersion(l.slice(4)).split("-");
  if (!parts.length || parts.some((p) => !p)) return undefined;
  return `GPT-${parts.map((p, i) => (i ? cap(p) : p)).join(" ")}`;
}

const BRANDS: Record<string, string> = { deepseek: "DeepSeek", minimax: "MiniMax", openai: "OpenAI" };

const word = (w: string): string =>
  BRANDS[w] ??
  (/^\d[\d.]*$|^o\d+$/.test(w)
    ? w
    : (w.length <= 4 && /^[a-z]+$/.test(w) && !/[aeiouy]/.test(w)) || /^\d+[bkm]$/.test(w)
      ? w.toUpperCase()
      : cap(w));

const tierOf = (tier: string, model: string): boolean => TIERS.has(tier) && Boolean(claude(model)?.toLowerCase().startsWith(tier));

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
