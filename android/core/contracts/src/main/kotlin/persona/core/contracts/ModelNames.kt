package persona.core.contracts

import java.util.Locale

/**
 * Shared friendly model-name formatter, context-window extractor, and model-identity comparator
 * (#26575 / #26534 / #27373). Mirrors `server/internal/modelname` and `web/src/lib/model-display.ts`
 * and is pinned by `spec/fixtures/model-names/names.json`.
 *
 * Display only: requests always carry the raw model ID.
 */
object ModelNames {
    private val ansiRe = Regex("\u001B\\[[\\d;]*[@-~]")
    private val outerWrapChars = charArrayOf('`', '*', '"', '\'')
    private val cutWindowRe = Regex(
        """^(.+?)\s*(?:\[(\d+(?:\.\d+)?)([km])]|\(\s*(\d+(?:\.\d+)?)([km])\s+context\s*\))$""",
        RegexOption.IGNORE_CASE,
    )
    private val bedrockVersionRe = Regex("""-v\d+:\d+$""")
    private val whitespaceRe = Regex("""\s+""")
    private val lowerWordRe = Regex("""^[a-z0-9.]+$""")
    private val sepRe = Regex("""[-_:]+""")
    private val spaceOrUnderscoreRe = Regex("""[\s_]+""")
    private val nameJoinSepRe = Regex("""[\s_-]+""")
    private val oneOrTwoDigitsRe = Regex("""^\d{1,2}$""")
    private val digitsOrDotsRe = Regex("""^\d[\d.]*$""")
    private val oSeriesRe = Regex("""^o\d+$""")
    private val lowerAsciiRe = Regex("""^[a-z]+$""")
    private val vowelRe = Regex("""[aeiouy]""")
    private val sizeTokenRe = Regex("""^\d+[bkm]$""")

    private val tiers = setOf("opus", "sonnet", "haiku", "fable")
    private val brands = mapOf(
        "deepseek" to "DeepSeek",
        "minimax" to "MiniMax",
        "openai" to "OpenAI",
    )

    private val qualifierRe = Regex("^(.*?)\\s*[(\uff08\\[]([^()\uff08\uff09\\[\\]]*)[)\uff09\\]]\\s*$")
    private val sizeQualifierRe = Regex(
        "^(\\d+(?:\\.\\d+)?)\\s*([km])(?:\\s*(?:context|ctx|tokens?|\u4e0a\u4e0b\u6587|\u30b3\u30f3\u30c6\u30ad\u30b9\u30c8))?$",
        RegexOption.IGNORE_CASE,
    )

    /**
     * [id] as people read it; `""` for an empty id or a placeholder such as `<synthetic>`.
     * A name a confirmation or a list gave instead of an id (`"`Opus 5.5`"`, `"seed Lite"`)
     * is read the same way, without its wrapping ([clean]).
     */
    fun display(id: String?): String {
        val s = clean(id)
        if (s.isEmpty() || placeholder(s)) return ""
        val base = core(s)
        if (base.isEmpty()) {
            val t = s.trim('/')
            return if (t.isNotEmpty() && t != s) display(t) else ""
        }
        claude(base)?.let { return it }
        gpt(base)?.let { return it }
        // A name, not an id (ids have no spaces): title-case its lower-case words ("seed Lite" -> "Seed Lite").
        if (whitespaceRe.containsMatchIn(base)) {
            return base.split(whitespaceRe).joinToString(" ") { w ->
                if (lowerWordRe.matches(w)) word(w) else w
            }
        }
        if (base.lowercase(Locale.ROOT) != base) return base
        return joinVersionDashes(base).split(sepRe).filter(String::isNotEmpty).joinToString(" ", transform = ::word)
    }

    /**
     * The context window a trailing size marker names, in capitals (`"[1m]"` -> `"1M"`,
     * `"(1M context)"` -> `"1M"`); `""` when the id has none.
     */
    fun contextSize(id: String?): String = cutWindow(clean(id)).second

    /**
     * A model as a confirmation or a list wrote it, without what wraps it: terminal ANSI styling,
     * Markdown code or bold marks and quotes around it, and what Claude Code appends after it
     * (`"`Opus 5.5` and saved as your default for new sessions"`). A plain id comes back trimmed.
     */
    fun clean(id: String?): String {
        var s = ansiRe.replace(id.orEmpty(), "")
        val saved = s.lowercase(Locale.ROOT).indexOf(" and saved as ")
        if (saved > 0) s = s.substring(0, saved)
        while (true) {
            val t = s.trim().trim(*outerWrapChars).trim()
            if (t == s) return s
            s = t
        }
    }

    /**
     * Whether [answered] (what the transcript or gateway reports wrote a reply) is the model [picked]:
     * the same model once where it runs, its context window, and its snapshot date are left out, in any
     * case and with any separators, by id or by display name, a Claude tier alias and that tier's model,
     * or a gateway's longer spelling of the same model. Each side is cleaned first ([clean]).
     * Returns false when either names no model.
     */
    fun same(picked: String?, answered: String?): Boolean {
        val p = key(picked)
        val a = key(answered)
        if (p.isEmpty() || a.isEmpty()) return false
        val n = named(picked)
        return p == a ||
            tierOf(p, a) ||
            tierOf(a, p) ||
            (n.isNotEmpty() && n == named(answered)) ||
            longer(p, a) ||
            longer(a, p)
    }

    /**
     * A name a list gives, without a trailing context-window qualifier (`"Opus 5.5 (1M context)"`,
     * `"Opus [1m]"` -> `"Opus 5.5"`, `"Opus"`), and the size it named (`"1M"`; `""` when none).
     * Another qualifier (`"Default (recommended)"`) stays untouched.
     */
    fun withoutContextQualifier(name: String): Pair<String, String> {
        val m = qualifierRe.matchEntire(name) ?: return name to ""
        val head = m.groupValues[1].trim()
        if (head.isEmpty()) return name to ""
        val size = sizeQualifierRe.matchEntire(m.groupValues[2].trim()) ?: return name to ""
        return head to (size.groupValues[1] + size.groupValues[2].uppercase(Locale.ROOT))
    }

    private fun key(id: String?): String {
        val s = clean(id)
        if (s.isEmpty() || placeholder(s)) return ""
        return joinVersionDashes(joined(core(s).lowercase(Locale.ROOT), spaceOrUnderscoreRe))
    }

    private fun named(id: String?): String = joined(display(id).lowercase(Locale.ROOT), nameJoinSepRe)

    private fun joined(s: String, seps: Regex): String = s.split(seps).filter(String::isNotEmpty).joinToString("-")

    private fun core(id: String): String {
        var s = cutWindow(id).first
        s = s.substringAfterLast('/')
        if (s.startsWith("~")) s = s.substring(1)
        val at = s.lowercase(Locale.ROOT).indexOf("anthropic.")
        if (at == 0 || (at in 2..9 && s[at - 1] == '.' && s.substring(0, at - 1).all { it in 'a'..'z' || it in 'A'..'Z' })) {
            s = s.substring(at + "anthropic.".length)
        }
        val vertex = s.lastIndexOf('@')
        if (vertex > 0) s = s.substring(0, vertex)
        s = bedrockVersionRe.replace(s, "")
        return cutDate(s)
    }

    /**
     * Join maximal runs of short numeric hyphen segments as dotted versions (`"5-4"` -> `"5.4"`). A run with a long
     * or leading-zero segment (`"2024-11-20"`, `"08-06"`) stays hyphenated. Display and comparison only.
     */
    private fun joinVersionDashes(s: String): String {
        val parts = s.split('-')
        fun short(p: String): Boolean =
            (p.length == 1 && p[0] in '0'..'9') ||
                (p.length == 2 && p[0] != '0' && p.all { it in '0'..'9' })
        val chunks = mutableListOf<String>()
        var i = 0
        while (i < parts.size) {
            if (!isAsciiDigits(parts[i])) {
                chunks.add(parts[i])
                i += 1
                continue
            }
            var j = i
            while (j + 1 < parts.size && isAsciiDigits(parts[j + 1])) j += 1
            val run = parts.subList(i, j + 1)
            val merged = run.size >= 2 && run.all { p -> short(p) }
            chunks.add(if (merged) run.joinToString(".") else run.joinToString("-"))
            i = j + 1
        }
        return chunks.joinToString("-")
    }

    /** Drop a trailing `-YYYYMMDD` / `-YYYYMMDD-N`, or a calendar-valid `-YYMMDD` / `-YYMMDD-N` (N 1-2 digits). */
    private fun cutDate(s: String): String {
        val i = s.lastIndexOf('-')
        if (i <= 0) return s
        val tail = s.substring(i + 1)
        if (tail.length <= 2 && isAsciiDigits(tail)) {
            val j = s.lastIndexOf('-', i - 1)
            if (j > 0) {
                val date = s.substring(j + 1, i)
                if ((date.length == 8 && isAsciiDigits(date)) ||
                    (date.length == 6 && isValidSixDigitDate(date))
                ) return s.substring(0, j)
            }
        }
        if (tail.length == 8 && isAsciiDigits(tail)) return s.substring(0, i)
        if (tail.length == 6 && isValidSixDigitDate(tail)) return s.substring(0, i)
        return s
    }

    /** Whether six digits name a real 2020-2099 Gregorian date (February has 29 in a leap year). */
    private fun isValidSixDigitDate(d: String): Boolean {
        if (d.length != 6 || !isAsciiDigits(d)) return false
        val yy = d.substring(0, 2).toInt()
        val mm = d.substring(2, 4).toInt()
        val dd = d.substring(4, 6).toInt()
        if (yy < 20 || yy > 99 || mm < 1 || mm > 12 || dd < 1) return false
        val days = intArrayOf(31, if (yy % 4 == 0) 29 else 28, 31, 30, 31, 30, 31, 31, 30, 31, 30, 31)
        return dd <= days[mm - 1]
    }

    private fun isAsciiDigits(s: String): Boolean = s.isNotEmpty() && s.all { it in '0'..'9' }

    private fun cutWindow(s: String): Pair<String, String> {
        val m = cutWindowRe.matchEntire(s) ?: return s to ""
        val num = m.groupValues[2].ifEmpty { m.groupValues[4] }
        val unit = m.groupValues[3].ifEmpty { m.groupValues[5] }
        return m.groupValues[1].trim() to (num + unit.uppercase(Locale.ROOT))
    }

    private fun cap(s: String): String =
        if (s.isEmpty()) s else s[0].uppercaseChar() + s.substring(1)

    private fun claude(s: String): String? {
        val l = s.lowercase(Locale.ROOT)
        if (l in tiers) return cap(l)
        if (!l.startsWith("claude-")) return null
        val parts = l.removePrefix("claude-").split('-')
        // A version part may be hyphen segments ("5-5") or a dotted group ("5.5"); each dot sub-part is 1-2 digits.
        fun versionPart(p: String) = p.isNotEmpty() && p.split(".").all { oneOrTwoDigitsRe.matches(it) }
        fun versions(xs: List<String>) = xs.all(::versionPart)
        if (parts[0] in tiers && versions(parts.drop(1))) {
            val ver = parts.drop(1).joinToString(".")
            return if (ver.isEmpty()) cap(parts[0]) else "${cap(parts[0])} $ver"
        }
        val last = parts.last()
        if (parts.size > 1 && last in tiers && versions(parts.dropLast(1))) {
            return "${cap(last)} ${parts.dropLast(1).joinToString(".")}"
        }
        return null
    }

    private fun gpt(s: String): String? {
        val l = s.lowercase(Locale.ROOT)
        if (!l.startsWith("gpt-")) return null
        val parts = joinVersionDashes(l.removePrefix("gpt-")).split('-')
        if (parts.isEmpty() || parts.any(String::isEmpty)) return null
        return "GPT-" + parts.mapIndexed { i, p -> if (i > 0) cap(p) else p }.joinToString(" ")
    }

    private fun word(w: String): String {
        brands[w]?.let { return it }
        if (digitsOrDotsRe.matches(w) || oSeriesRe.matches(w)) return w
        if (w.length <= 4 && lowerAsciiRe.matches(w) && !vowelRe.containsMatchIn(w)) return w.uppercase(Locale.ROOT)
        if (sizeTokenRe.matches(w)) return w.uppercase(Locale.ROOT)
        return cap(w)
    }

    private fun tierOf(tier: String, model: String): Boolean =
        tier in tiers && claude(model)?.lowercase(Locale.ROOT)?.startsWith(tier) == true

    private fun longer(long: String, short: String): Boolean =
        short.contains('-') && long.endsWith("-$short")

    private fun placeholder(s: String): Boolean = s.startsWith("<") && s.endsWith(">")
}
