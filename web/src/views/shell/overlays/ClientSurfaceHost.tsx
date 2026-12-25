// Mounted once from the app root. This file stays on the first screen, so it only reads the hub's feature list:
// the listener loads after first messages when the hub advertises `client_surface_bridge`, and the preview card loads
// only when a preview command arrives.
import { lazy, Suspense, useEffect, useState } from "react";
import type { ClientSurfacePreview } from "../../../lib/client-surface-bridge";
import { afterFirstMessages } from "../../../lib/first-screen-gate";
import { onHubEvent, useStore } from "../../../lib/store";

const ClientSurfacePreviewOverlay = lazy(() => import("./ClientSurfacePreviewOverlay"));

const FEATURE = "client_surface_bridge";

export function ClientSurfaceHost() {
  const on = useStore((s) => s.features.includes(FEATURE));
  const [preview, setPreview] = useState<ClientSurfacePreview | null>(null);
  useEffect(() => {
    if (!on) return;
    let stop = () => {};
    let live = true;
    void afterFirstMessages().then(async () => {
      if (!live) return;
      const { startClientSurfaceBridge } = await import("../../../lib/client-surface-bridge");
      if (!live) return;
      stop = startClientSurfaceBridge({ onHub: onHubEvent, onPreview: setPreview });
    });
    return () => {
      live = false;
      stop();
      setPreview(null);
    };
  }, [on]);
  if (!preview) return null;
  return (
    <Suspense fallback={null}>
      <ClientSurfacePreviewOverlay preview={preview} onClose={() => setPreview(null)} />
    </Suspense>
  );
}
