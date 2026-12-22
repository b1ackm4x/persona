// Package modelname says a model id the way people read it (#26534, docs/assistant/model-config.md "Model names"):
// "seed-ultrafast[1m]" is "Seed Ultrafast", "claude-opus-5-5" is "Opus 5.5", "passthrough/<route>/gpt-6.2-sol" is
// "GPT-6.2 Sol". Where a model runs (a gateway's route, Bedrock's region and vendor, Vertex's "@date", a snapshot's
// date stamp) and how large its context window is ("[1m]") are not part of its name. It formats; it never guesses a
// model from a catalog, and a name with capitals of its own ("GLM-4.6") is kept as written.
//
// The web's twin is web/src/lib/model-display.ts. Both are pinned by spec/fixtures/model-names/names.json, which the
// other clients check too, so every screen names a model alike. Requests always carry the raw id; a name is display
// only and never flows back.
//
//persona:layer library
package modelname

import "strings"

// Display is id as people read it; "" for an empty id or a placeholder such as "<synthetic>". A name a confirmation
// or a list gave instead of an id ("`Opus 5.5`", "seed Lite") is read the same way, without its wrapping (Clean).
func Display(id string) string {
	s := Clean(id)
	if s == "" || placeholder(s) {
		return ""
	}
	base := core(s)
	if base == "" {
		// nothing after the route's last "/" ("vendor/"): the route itself, else nothing
		if t := strings.Trim(s, "/"); t != "" && t != s {
			return Display(t)
		}
		return ""
	}
	if name, ok := claude(base); ok {
		return name
	}
	if name, ok := gpt(base); ok {
		return name
	}
	if strings.ContainsAny(base, " \t") {
		// a name, not an id (ids have no spaces): its lower-case words as a name's ("seed Lite" → "Seed Lite"), the
		// others as written
		words := strings.Fields(base)
		for i, w := range words {
			if lowerWord(w) {
				words[i] = word(w)
			}
		}
		return strings.Join(words, " ")
	}
	if strings.ToLower(base) != base {
		return base // its own capitals: written the way its maker writes it
	}
	base = joinVersionDashes(base)
	words := strings.FieldsFunc(base, func(r rune) bool { return r == '-' || r == '_' || r == ':' })
	for i, w := range words {
		words[i] = word(w)
	}
	return strings.Join(words, " ")
}

// ContextSize is the context window a trailing size marker names, in capitals ("[1m]" → "1M", "[200k]" → "200K",
// a name's "(1M context)" → "1M"); "" when id has none.
func ContextSize(id string) string {
	_, size := cutWindow(Clean(id))
	return size
}

// Clean is a model as a confirmation or a list wrote it, without what wraps it: terminal styling, Markdown code or bold
// marks and quotes around it, and what Claude Code says after it ("Set model to `Opus 5.5` and saved as your default
// for new sessions"). A plain id comes back trimmed.
func Clean(s string) string {
	s = withoutANSI(s)
	if i := strings.Index(strings.ToLower(s), " and saved as "); i > 0 {
		s = s[:i]
	}
	for {
		t := strings.TrimSpace(strings.Trim(strings.TrimSpace(s), "`*\"'"))
		if t == s {
			return s
		}
		s = t
	}
}

// withoutANSI is s without terminal styling sequences ("\x1b[1m").
func withoutANSI(s string) string {
	if !strings.Contains(s, "\x1b[") {
		return s
	}
	var b strings.Builder
	for i := 0; i < len(s); i++ {
		if s[i] == 0x1b && i+1 < len(s) && s[i+1] == '[' {
			j := i + 2
			for j < len(s) && (s[j] >= '0' && s[j] <= '9' || s[j] == ';') {
				j++
			}
			if j < len(s) && s[j] >= '@' && s[j] <= '~' {
				i = j
				continue
			}
		}
		b.WriteByte(s[i])
	}
	return b.String()
}

// Same says whether answered (what a transcript or gateway reports wrote a reply) is the model picked: the same model
// once where it runs, its window and its snapshot date are left out, in any case and with any separators ("seed Lite"
// for "seed-lite"), by id or by the name an id reads as ("Opus 5.5" for "claude-opus-5-5"), a Claude tier alias
// ("opus") and that tier's model, or a gateway's longer spelling of the same model ("auto-claude-opus-5-5" for
// "claude-opus-5-5"). Each side is read without its wrapping first (Clean). false when either says no model.
func Same(picked, answered string) bool {
	p, a := key(picked), key(answered)
	if p == "" || a == "" {
		return false
	}
	if n := named(picked); p == a || tierOf(p, a) || tierOf(a, p) || n != "" && n == named(answered) {
		return true
	}
	return longer(p, a) || longer(a, p)
}

// key is the comparable form of id: core, in lower case, a run of spaces or underscores as one "-", and hyphenated
// short version segments joined as dots ("glm-5-4" and "glm-5.4" compare equal).
func key(id string) string {
	s := Clean(id)
	if s == "" || placeholder(s) {
		return ""
	}
	return joinVersionDashes(joined(strings.ToLower(core(s)), " \t_"))
}

// joinVersionDashes joins every maximal run of non-empty pure-digit "-" segments whose segments are all short
// version components ("0".."9" or "10".."99", so no leading zero) with dots ("5-4" → "5.4"). A run with a long
// or leading-zero segment ("2024-11-20", "08-06") stays hyphenated. Display and comparison only; ids are never rewritten.
func joinVersionDashes(s string) string {
	parts := strings.Split(s, "-")
	short := func(p string) bool {
		return len(p) == 1 && p[0] >= '0' && p[0] <= '9' || len(p) == 2 && p[0] != '0' && digits(p)
	}
	chunks := make([]string, 0, len(parts))
	for i := 0; i < len(parts); {
		if !digits(parts[i]) {
			chunks = append(chunks, parts[i])
			i++
			continue
		}
		j := i
		for j+1 < len(parts) && digits(parts[j+1]) {
			j++
		}
		run := parts[i : j+1]
		merged := len(run) >= 2
		for _, p := range run {
			if !short(p) {
				merged = false
				break
			}
		}
		if merged {
			chunks = append(chunks, strings.Join(run, "."))
		} else {
			chunks = append(chunks, strings.Join(run, "-"))
		}
		i = j + 1
	}
	return strings.Join(chunks, "-")
}

// named is the comparable form of the name id reads as (Display): in lower case, its words joined by "-".
func named(id string) string {
	return joined(strings.ToLower(Display(id)), " \t_-")
}

// joined is s with every run of the separators seps as one "-".
func joined(s, seps string) string {
	return strings.Join(strings.FieldsFunc(s, func(r rune) bool { return strings.ContainsRune(seps, r) }), "-")
}

// core is id without what only says where or how it runs: the window marker, a route ("vendor/model"), a gateway's
// "latest" tilde, Bedrock's "us.anthropic." and "-v1:0", Vertex's "@date", a trailing date stamp ("-20250929", with a
// build counter "-20261124-1").
func core(s string) string {
	s, _ = cutWindow(s)
	if i := strings.LastIndexByte(s, '/'); i >= 0 {
		s = s[i+1:]
	}
	s = strings.TrimPrefix(s, "~")
	if i := strings.Index(strings.ToLower(s), "anthropic."); i == 0 || i > 1 && i <= 9 && s[i-1] == '.' && letters(s[:i-1]) {
		s = s[i+len("anthropic."):]
	}
	if i := strings.LastIndexByte(s, '@'); i > 0 {
		s = s[:i]
	}
	s = cutBedrockVersion(s)
	return cutDate(s)
}

// cutWindow splits a trailing "[<number>k]" or "[<number>m]" off id, or a name's "(<number>M context)", and says it in
// capitals.
func cutWindow(s string) (string, string) {
	if base, size, ok := cutContextQualifier(s); ok {
		return base, size
	}
	if !strings.HasSuffix(s, "]") {
		return s, ""
	}
	open := strings.LastIndexByte(s, '[')
	if open <= 0 {
		return s, ""
	}
	inner := strings.ToLower(s[open+1 : len(s)-1])
	if len(inner) < 2 {
		return s, ""
	}
	unit := inner[len(inner)-1]
	num := inner[:len(inner)-1]
	if unit != 'k' && unit != 'm' || !number(num) {
		return s, ""
	}
	return strings.TrimSpace(s[:open]), num + strings.ToUpper(string(unit))
}

// cutContextQualifier splits a trailing "(<number>k context)" or "(<number>m context)" off a name ("Opus (1M
// context)", how Claude Code names a tier alias with a 1M window).
func cutContextQualifier(s string) (string, string, bool) {
	rest, ok := strings.CutSuffix(s, ")")
	if !ok {
		return "", "", false
	}
	open := strings.LastIndexByte(rest, '(')
	if open <= 0 {
		return "", "", false
	}
	size, ok := strings.CutSuffix(strings.ToLower(strings.TrimSpace(rest[open+1:])), " context")
	if size = strings.TrimSpace(size); !ok || len(size) < 2 {
		return "", "", false
	}
	unit, num := size[len(size)-1], size[:len(size)-1]
	if unit != 'k' && unit != 'm' || !number(num) {
		return "", "", false
	}
	base := strings.TrimSpace(rest[:open])
	if base == "" {
		return "", "", false
	}
	return base, num + strings.ToUpper(string(unit)), true
}

// cutBedrockVersion drops Bedrock's "-v<digits>:<digits>" at the end ("deepseek-v3" keeps its "v3": no colon).
func cutBedrockVersion(s string) string {
	colon := strings.LastIndexByte(s, ':')
	if colon < 0 || !digits(s[colon+1:]) {
		return s
	}
	v := strings.LastIndex(s[:colon], "-v")
	if v < 0 || !digits(s[v+2:colon]) {
		return s
	}
	return s[:v]
}

// cutDate drops a trailing "-YYYYMMDD" / "-YYYYMMDD-N", or a calendar-valid "-YYMMDD" / "-YYMMDD-N" with a
// one- or two-digit build counter, when something is left before it. Six-digit stamps are accepted only when they
// name a real 2020-2099 date, so numeric ids such as "010101" or "261301" stay.
func cutDate(s string) string {
	t := s
	if i := strings.LastIndexByte(t, '-'); i > 0 {
		tail := t[i+1:]
		if len(tail) <= 2 && digits(tail) {
			if j := strings.LastIndexByte(t[:i], '-'); j > 0 {
				date := t[j+1 : i]
				if len(date) == 8 && digits(date) {
					return t[:j]
				}
				if len(date) == 6 && isValidSixDigitDate(date) {
					return t[:j]
				}
			}
		}
		if len(tail) == 8 && digits(tail) {
			return t[:i]
		}
		if len(tail) == 6 && isValidSixDigitDate(tail) {
			return t[:i]
		}
	}
	return s
}

// isValidSixDigitDate reports whether d is exactly six ASCII digits naming a Gregorian date in 2020-2099: yy is
// 20..99, mm 1..12 and dd within the month's days (February has 29 in a leap year, which for this range is yy%4==0).
func isValidSixDigitDate(d string) bool {
	if len(d) != 6 || !digits(d) {
		return false
	}
	yy := int(d[0]-'0')*10 + int(d[1]-'0')
	mm := int(d[2]-'0')*10 + int(d[3]-'0')
	dd := int(d[4]-'0')*10 + int(d[5]-'0')
	if yy < 20 || yy > 99 || mm < 1 || mm > 12 || dd < 1 {
		return false
	}
	days := [12]int{31, 28, 31, 30, 31, 30, 31, 31, 30, 31, 30, 31}
	if mm == 2 && yy%4 == 0 {
		days[1] = 29
	}
	return dd <= days[mm-1]
}

// claude names Claude's ids: "claude-opus-5-5" → "Opus 5.5", "claude-3-5-sonnet" → "Sonnet 3.5", a tier alias
// ("opus") → "Opus".
func claude(s string) (string, bool) {
	l := strings.ToLower(s)
	if tier(l) {
		return title(l), true
	}
	rest, ok := strings.CutPrefix(l, "claude-")
	if !ok {
		return "", false
	}
	parts := strings.Split(rest, "-")
	if tier(parts[0]) && allVersion(parts[1:]) {
		return strings.TrimSpace(title(parts[0]) + " " + strings.Join(parts[1:], ".")), true
	}
	last := parts[len(parts)-1]
	if len(parts) > 1 && tier(last) && allVersion(parts[:len(parts)-1]) {
		return title(last) + " " + strings.Join(parts[:len(parts)-1], "."), true
	}
	return "", false
}

// gpt names GPT ids: "gpt-6.2-sol" → "GPT-6.2 Sol", "gpt-4o-mini" → "GPT-4o Mini".
func gpt(s string) (string, bool) {
	rest, ok := strings.CutPrefix(strings.ToLower(s), "gpt-")
	if !ok || rest == "" {
		return "", false
	}
	parts := strings.Split(joinVersionDashes(rest), "-")
	for _, p := range parts {
		if p == "" {
			return "", false
		}
	}
	for i := 1; i < len(parts); i++ {
		parts[i] = title(parts[i])
	}
	return "GPT-" + strings.Join(parts, " "), true
}

// brands are the makers' own spellings of words that title case gets wrong.
var brands = map[string]string{"deepseek": "DeepSeek", "minimax": "MiniMax", "openai": "OpenAI"}

// word is one lower-case word of an id as a name: numbers and OpenAI's "o3" as they are, a maker's spelling, a short
// word without vowels in capitals ("glm", "vl"), a size in capitals ("32b"), else its first letter in capitals.
func word(w string) string {
	switch {
	case w == "":
		return w
	case brands[w] != "":
		return brands[w]
	case version(w):
		return w
	case len(w) >= 2 && w[0] == 'o' && digits(w[1:]):
		return w
	case len(w) <= 4 && letters(w) && !strings.ContainsAny(w, "aeiouy"):
		return strings.ToUpper(w)
	case len(w) >= 2 && digits(w[:len(w)-1]) && strings.ContainsRune("bkm", rune(w[len(w)-1])):
		return strings.ToUpper(w)
	}
	return title(w)
}

// tierOf: tier is a Claude tier alias and model is that tier's Claude model.
func tierOf(tierID, model string) bool {
	if !tier(tierID) {
		return false
	}
	name, ok := claude(model)
	return ok && strings.HasPrefix(strings.ToLower(name), tierID)
}

// longer: long is short with a gateway's word or words before it ("auto-claude-opus-5-5" for "claude-opus-5-5"); short
// has more than one word, so "x-pro" never stands for "pro".
func longer(long, short string) bool {
	return strings.Contains(short, "-") && strings.HasSuffix(long, "-"+short)
}

func tier(s string) bool { return s == "opus" || s == "sonnet" || s == "haiku" || s == "fable" }

func placeholder(s string) bool { return strings.HasPrefix(s, "<") && strings.HasSuffix(s, ">") }

func title(s string) string {
	if s == "" {
		return s
	}
	return strings.ToUpper(s[:1]) + s[1:]
}

// allVersion: every part is a one- or two-digit number, or a dotted group of such numbers ("5.5"); an empty
// sub-part ("5..5") is rejected.
func allVersion(parts []string) bool {
	for _, p := range parts {
		if p == "" {
			return false
		}
		for _, sub := range strings.Split(p, ".") {
			if len(sub) == 0 || len(sub) > 2 || !digits(sub) {
				return false
			}
		}
	}
	return true
}

// version: digits and dots, starting with a digit ("3.2", "20").
func version(s string) bool {
	if s == "" || s[0] < '0' || s[0] > '9' {
		return false
	}
	for i := 0; i < len(s); i++ {
		if (s[i] < '0' || s[i] > '9') && s[i] != '.' {
			return false
		}
	}
	return true
}

func number(s string) bool {
	if s == "" {
		return false
	}
	dot := false
	for i := 0; i < len(s); i++ {
		switch {
		case s[i] >= '0' && s[i] <= '9':
		case s[i] == '.' && !dot && i > 0 && i < len(s)-1:
			dot = true
		default:
			return false
		}
	}
	return true
}

// lowerWord: a word of a name in lower-case letters, digits and dots only, which word may write as a name's.
func lowerWord(s string) bool {
	for i := 0; i < len(s); i++ {
		if (s[i] < 'a' || s[i] > 'z') && (s[i] < '0' || s[i] > '9') && s[i] != '.' {
			return false
		}
	}
	return s != ""
}

func digits(s string) bool {
	if s == "" {
		return false
	}
	for i := 0; i < len(s); i++ {
		if s[i] < '0' || s[i] > '9' {
			return false
		}
	}
	return true
}

func letters(s string) bool {
	if s == "" {
		return false
	}
	for i := 0; i < len(s); i++ {
		if (s[i] < 'a' || s[i] > 'z') && (s[i] < 'A' || s[i] > 'Z') {
			return false
		}
	}
	return true
}
