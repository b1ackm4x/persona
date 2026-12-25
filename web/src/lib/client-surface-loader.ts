// Lazy runtime wiring for the domain-neutral Client Surface Bridge.
// Keeps the bridge receiver out of the first-screen bundle and avoids network fetches when unused.

export const CLIENT_SURFACE_BRIDGE_FEATURE = "client_surface_bridge";
export const CLIENT_SURFACE_COMMAND_EVENT = "client_surface_command";

export interface ClientSurfaceFeatureState {
  readonly features: readonly string[];
  readonly readOnlySession: boolean;
}

export function supportsClientSurfaceBridgeState(state: ClientSurfaceFeatureState): boolean {
  return state.features.includes(CLIENT_SURFACE_BRIDGE_FEATURE) && !state.readOnlySession;
}

export type ClientSurfaceCommandReceiver = (msg: Record<string, unknown>) => unknown;

export interface ConnectClientSurfaceBridgeOptions {
  supports: () => boolean;
  onHub: (type: string, listener: (msg: Record<string, unknown>) => void) => () => void;
  onFirstMessages: (run: () => void) => () => void;
  loadReceiver: () => Promise<ClientSurfaceCommandReceiver>;
}

/**
 * Attaches the lazy Client Surface Bridge listener:
 * - zero chunk requests when `client_surface_bridge` is absent or the session is read-only;
 * - cached promise loader that resets to `null` on rejection so stale asset hashes retry cleanly;
 * - ordered delivery queue that re-checks `supports()` once the chunk resolves;
 * - optional post-first-screen warm-up only when already active.
 */
export function connectClientSurfaceBridge(opts: ConnectClientSurfaceBridgeOptions): () => void {
  let receiverPromise: Promise<ClientSurfaceCommandReceiver> | null = null;
  let commandChain: Promise<void> = Promise.resolve();
  let stopped = false;

  function loadClientSurfaceBridge(): Promise<ClientSurfaceCommandReceiver> {
    if (!receiverPromise) {
      receiverPromise = opts.loadReceiver().catch((err) => {
        receiverPromise = null;
        throw err;
      });
    }
    return receiverPromise;
  }

  const cancelWarmup = opts.onFirstMessages(() => {
    if (!stopped && opts.supports()) {
      void loadClientSurfaceBridge().catch(() => {});
    }
  });

  const offHub = opts.onHub(CLIENT_SURFACE_COMMAND_EVENT, (msg) => {
    if (stopped || !opts.supports()) return;
    commandChain = commandChain
      .then(() => loadClientSurfaceBridge())
      .then((receive) => {
        if (!stopped && opts.supports()) receive(msg);
      })
      .catch(() => {
        // Leave transient chunk errors non-fatal; receiverPromise was cleared for the next command.
      });
  });

  return () => {
    stopped = true;
    cancelWarmup();
    offHub();
  };
}
