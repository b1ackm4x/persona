// Lazy top-right preview card for the Client Surface Bridge.
// Loaded only when `preview.show` arrives; renders plain text only with Persona semantic design tokens.
import { useEffect, useLayoutEffect, useRef } from "react";
import { createPortal } from "react-dom";
import { t } from "../../../i18n";
import {
  resolveClientSurfaceRoutePath,
  validateClientSurfacePath,
  type ClientSurfacePreview,
  type ClientSurfacePreviewStatus,
} from "../../../lib/client-surface-bridge";
import { navigate } from "../../../lib/router";
import type { StatusMarkState } from "../../../lib/types";
import { Button, cx, IconButton } from "../../../ui/atoms";
import { useEscapeClose } from "../../../ui/overlay";
import { prefersReducedMotion } from "../../../ui/stream/motion";
import { StatusMark } from "../../../ui/StatusMark";

const STATUS_MARK_STATE: Record<ClientSurfacePreviewStatus, StatusMarkState> = {
  needs_you: "needs_you",
  blocked: "error",
  working: "working",
  unread: "unread",
  idle: "idle",
  unbound: "unknown",
  offline: "offline",
};

const STATUS_PILL_TONE: Record<ClientSurfacePreviewStatus, string> = {
  needs_you: "bg-field text-status-needs-ink",
  blocked: "bg-danger-wash text-red",
  working: "bg-field text-orange",
  unread: "bg-green-tint text-green",
  idle: "bg-field text-ink-2",
  unbound: "bg-field text-ink-3",
  offline: "bg-field text-ink-3",
};

function statusLabel(status: ClientSurfacePreviewStatus): string {
  switch (status) {
    case "needs_you":
      return t("client-surface.status_needs_you");
    case "blocked":
      return t("client-surface.status_blocked");
    case "working":
      return t("client-surface.status_working");
    case "unread":
      return t("client-surface.status_unread");
    case "idle":
      return t("client-surface.status_idle");
    case "unbound":
      return t("client-surface.status_unbound");
    case "offline":
      return t("client-surface.status_offline");
  }
}

export default function ClientSurfacePreviewOverlay({
  preview,
  onClose,
}: {
  preview: ClientSurfacePreview;
  onClose: () => void;
}) {
  const closeRef = useRef(onClose);
  useLayoutEffect(() => {
    closeRef.current = onClose;
  });

  useEscapeClose(true, () => closeRef.current());

  useEffect(() => {
    const timer = setTimeout(() => closeRef.current(), preview.ttlMs);
    return () => clearTimeout(timer);
  }, [preview.ttlMs, preview.seq]);

  const safeOpenPath = preview.openPath ? validateClientSurfacePath(preview.openPath) : null;

  return createPortal(
    <aside
      role="status"
      aria-live="polite"
      aria-atomic="true"
      aria-label={t("client-surface.region_label")}
      data-testid="client-surface-preview"
      data-preview-status={preview.status ?? undefined}
      className="fixed right-3 z-50 w-80 max-w-[calc(100vw-1.5rem)] rounded-card border border-line bg-surface p-3.5 text-ink shadow-overlay motion-reduce:animate-none"
      style={{
        top: "calc(var(--mac-titlebar-inset, 0px) + 0.75rem)",
        animation: prefersReducedMotion()
          ? undefined
          : "pop-in var(--duration-fast, 160ms) var(--ease-out-strong, ease-out)",
      }}
    >
      <div className="flex items-start gap-2.5">
        <div className="min-w-0 flex-1">
          {(preview.slotLabel || preview.status || preview.badge) && (
            <div className="mb-1 flex flex-wrap items-center gap-1.5">
              {preview.slotLabel && (
                <span
                  data-testid="client-surface-preview-slot"
                  className="inline-flex shrink-0 items-center rounded-chip border border-line bg-inset px-1.5 py-0.5 font-mono text-submeta font-medium text-ink-2"
                >
                  {preview.slotLabel}
                </span>
              )}
              {preview.status && (
                <span
                  data-testid="client-surface-preview-status"
                  className={cx(
                    "inline-flex min-h-5 shrink-0 items-center gap-1.5 whitespace-nowrap rounded-full px-2 py-0.5 text-submeta font-medium",
                    STATUS_PILL_TONE[preview.status],
                  )}
                >
                  <StatusMark state={STATUS_MARK_STATE[preview.status]} size="sm" label={false} />
                  {statusLabel(preview.status)}
                </span>
              )}
              {preview.badge && (
                <span
                  data-testid="client-surface-preview-badge"
                  className="inline-flex min-w-0 max-w-full items-center truncate rounded-chip bg-field px-1.5 py-0.5 text-submeta font-medium text-ink-2"
                >
                  {preview.badge}
                </span>
              )}
            </div>
          )}
          <p data-testid="client-surface-preview-title" className="line-clamp-2 text-card-title font-semibold text-ink">
            {preview.title}
          </p>
          {preview.subtitle && (
            <p data-testid="client-surface-preview-subtitle" className="mt-0.5 line-clamp-2 text-meta text-ink-2">
              {preview.subtitle}
            </p>
          )}
        </div>
        <IconButton
          icon="x"
          label={t("client-surface.close")}
          size={28}
          testId="client-surface-preview-close"
          onClick={onClose}
        />
      </div>
      {safeOpenPath && (
        <div className="mt-3 flex items-center justify-end">
          <Button
            tone="secondary"
            size="sm"
            testId="client-surface-preview-open"
            onClick={() => {
              navigate(resolveClientSurfaceRoutePath(safeOpenPath));
              closeRef.current();
            }}
          >
            {preview.actionLabel ?? t("client-surface.open")}
          </Button>
        </div>
      )}
    </aside>,
    document.body,
  );
}
