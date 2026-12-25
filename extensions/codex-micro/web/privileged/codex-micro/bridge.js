// Persona host adapter for Codex Micro Workbench across Web and Desktop clients.

export function resolveBridgeHost(win = typeof window !== "undefined" ? window : null) {
  if (!win || typeof win !== "object") return null;
  if (win.persona && typeof win.persona === "object") {
    return win.persona;
  }
  if (win.__CODEX_MICRO_PREVIEW_BRIDGE__ && typeof win.__CODEX_MICRO_PREVIEW_BRIDGE__ === "object") {
    return win.__CODEX_MICRO_PREVIEW_BRIDGE__;
  }
  return null;
}

export function unwrapData(result) {
  if (result && typeof result === "object" && "data" in result && result.data !== undefined) {
    return result.data;
  }
  return result;
}

export function normalizeError(err) {
  if (err && typeof err === "object") {
    const code = typeof err.code === "string" ? err.code : "";
    const message = typeof err.message === "string" ? err.message : String(err);
    return Object.assign(new Error(message || "Request failed"), { code });
  }
  return Object.assign(new Error(String(err || "Request failed")), { code: "" });
}

export function queryWorkbenchState(params = {}, win) {
  const host = resolveBridgeHost(win);
  const runner =
    host?.data && typeof host.data.query === "function"
      ? () => host.data.query("workbench_state", params)
      : host?.ui && typeof host.ui.query === "function"
        ? () => host.ui.query("workbench_state", params)
        : typeof host?.query === "function"
          ? () => host.query("workbench_state", params)
          : null;
  if (runner) {
    let pending;
    try {
      pending = Promise.resolve(runner());
    } catch (err) {
      return Promise.reject(normalizeError(err));
    }
    return pending.then(unwrapData, (err) => {
      throw normalizeError(err);
    });
  }
  if (host && typeof host === "object" && (host.workbench_state || host.state)) {
    return Promise.resolve(unwrapData(host.workbench_state || host.state));
  }
  return Promise.reject(Object.assign(new Error("Host unavailable"), { code: "unavailable" }));
}

// Invokes the host action bridge SYNCHRONOUSLY on the caller stack to preserve
// clickEventPhase > 0 user-gesture gating across Web, Desktop, and Mobile hosts.
export function invokeAction(name, params = {}, win) {
  const host = resolveBridgeHost(win);
  const runner =
    host?.actions && typeof host.actions.invoke === "function"
      ? () => host.actions.invoke(name, params)
      : host?.ui && typeof host.ui.action === "function"
        ? () => host.ui.action(name, params)
        : typeof host?.invoke === "function"
          ? () => host.invoke(name, params)
          : typeof host?.onAction === "function"
            ? () => host.onAction(name, params)
            : null;
  if (!runner) {
    return Promise.reject(Object.assign(new Error("Host actions unavailable"), { code: "unavailable" }));
  }
  let pending;
  try {
    pending = Promise.resolve(runner());
  } catch (err) {
    return Promise.reject(normalizeError(err));
  }
  return pending.then(
    (res) => {
      if (!res || typeof res !== "object") {
        return { toast: "", data: res ?? null };
      }
      if ("data" in res || "toast" in res) {
        return {
          toast: typeof res.toast === "string" ? res.toast : "",
          data: "data" in res ? res.data : res,
        };
      }
      return { toast: "", data: res };
    },
    (err) => {
      throw normalizeError(err);
    }
  );
}

export function copyText(text, win, nav = typeof navigator !== "undefined" ? navigator : null) {
  const host = resolveBridgeHost(win);
  if (host?.clipboard && typeof host.clipboard.copy === "function") {
    try {
      return Promise.resolve(host.clipboard.copy(text)).then(
        () => ({ ok: true }),
        (err) => ({ ok: false, error: String(err?.message || err || "") })
      );
    } catch (err) {
      return Promise.resolve({ ok: false, error: String(err?.message || err || "") });
    }
  }
  if (nav?.clipboard && typeof nav.clipboard.writeText === "function") {
    try {
      return Promise.resolve(nav.clipboard.writeText(text)).then(
        () => ({ ok: true }),
        (err) => ({ ok: false, error: String(err?.message || err || "") })
      );
    } catch (err) {
      return Promise.resolve({ ok: false, error: String(err?.message || err || "") });
    }
  }
  return Promise.resolve({ ok: false, error: "" });
}

export function applyThemeSnapshot(theme, doc = typeof document !== "undefined" ? document : null) {
  if (!theme || typeof theme !== "object" || !doc?.documentElement) return;
  const root = doc.documentElement;
  root.classList.add("theme-switching");
  const dark = Boolean(theme.dark);
  root.dataset.scheme = dark ? "dark" : "light";
  root.style.colorScheme = dark ? "dark" : "light";
  const vars = theme.vars || theme.tokens;
  if (vars && typeof vars === "object") {
    for (const [key, value] of Object.entries(vars)) {
      if (typeof key === "string" && key.startsWith("--p-") && typeof value === "string" && value.trim()) {
        root.style.setProperty(key, value);
      }
    }
  }
  if (typeof requestAnimationFrame === "function") {
    requestAnimationFrame(() => root.classList.remove("theme-switching"));
  } else {
    root.classList.remove("theme-switching");
  }
}

export function subscribeTheme(onChange, win) {
  const host = resolveBridgeHost(win);
  if (!host?.theme) {
    const targetWin = win || (typeof window !== "undefined" ? window : null);
    const mq =
      targetWin && typeof targetWin.matchMedia === "function"
        ? targetWin.matchMedia("(prefers-color-scheme: dark)")
        : null;
    const initial = { dark: mq ? Boolean(mq.matches) : true, vars: {} };
    applyThemeSnapshot(initial);
    if (typeof onChange === "function") onChange(initial);
    if (mq && typeof mq.addEventListener === "function") {
      const handler = (ev) => {
        const next = { dark: Boolean(ev.matches), vars: {} };
        applyThemeSnapshot(next);
        if (typeof onChange === "function") onChange(next);
      };
      mq.addEventListener("change", handler);
      return () => mq.removeEventListener("change", handler);
    }
    return () => {};
  }

  const initial = {
    dark: Boolean(host.theme.dark),
    vars: host.theme.vars || host.theme.tokens || {},
  };
  applyThemeSnapshot(initial);
  if (typeof onChange === "function") onChange(initial);

  if (typeof host.theme.subscribe === "function") {
    return host.theme.subscribe((next) => {
      const normalized = {
        dark: Boolean(next?.dark),
        vars: next?.vars || next?.tokens || {},
      };
      applyThemeSnapshot(normalized);
      if (typeof onChange === "function") onChange(normalized);
    });
  }
  return () => {};
}

// Coalesces rapid invalidate bursts and discards out-of-order stale responses.
export function createRefreshCoordinator(loader, debounceMs = 48) {
  let latestSeq = 0;
  let appliedSeq = 0;
  let inFlightCount = 0;
  let queuedAfterFlight = false;
  let debounceTimer = null;

  function clearPendingTimer() {
    if (debounceTimer !== null) {
      clearTimeout(debounceTimer);
      debounceTimer = null;
    }
  }

  async function runNow(onState, onError) {
    clearPendingTimer();
    const seq = ++latestSeq;
    inFlightCount += 1;
    try {
      const snapshot = await loader();
      if (seq >= appliedSeq) {
        appliedSeq = seq;
        if (typeof onState === "function") onState(snapshot);
      }
      return snapshot;
    } catch (err) {
      if (seq >= appliedSeq && typeof onError === "function") {
        onError(err);
      }
      throw err;
    } finally {
      inFlightCount = Math.max(0, inFlightCount - 1);
      if (queuedAfterFlight && inFlightCount === 0) {
        queuedAfterFlight = false;
        schedule(onState, onError);
      }
    }
  }

  function schedule(onState, onError) {
    if (inFlightCount > 0) {
      queuedAfterFlight = true;
      return;
    }
    if (debounceTimer !== null) return;
    debounceTimer = setTimeout(() => {
      debounceTimer = null;
      runNow(onState, onError).catch(() => {});
    }, debounceMs);
  }

  function dispose() {
    clearPendingTimer();
    queuedAfterFlight = false;
  }

  return { runNow, schedule, dispose };
}

export function subscribeInvalidate(onInvalidate, { debounceMs = 48, win } = {}) {
  const host = resolveBridgeHost(win);
  if (!host?.events || typeof host.events.subscribe !== "function") {
    return () => {};
  }
  let timer = null;
  let unsub = null;
  try {
    unsub = host.events.subscribe("ui.invalidate", () => {
      if (debounceMs <= 0) {
        onInvalidate();
        return;
      }
      if (timer !== null) return;
      timer = setTimeout(() => {
        timer = null;
        onInvalidate();
      }, debounceMs);
    });
  } catch {
    return () => {};
  }
  return () => {
    if (timer !== null) {
      clearTimeout(timer);
      timer = null;
    }
    if (typeof unsub === "function") {
      unsub();
    }
  };
}
