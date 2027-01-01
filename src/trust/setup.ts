import type { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js';
import { REQUIRE_TRUST, TRUSTED_PATHS, TRUST_STORE } from '../config.js';
import { registerTrustTools } from '../tools/trust.tools.js';
import { installTrustGate, TrustGate } from './gate.js';
import { TrustRegistry } from './registry.js';

/** Overrides for tests and embedders; defaults come from server config. */
export interface TrustSetupOptions {
  enabled?: boolean;
  trustedPaths?: readonly string[];
  storePath?: string;
}

/** Installs the trust gate and git_trust tool when trust enforcement is enabled. */
export function setupTrust(server: McpServer, options: TrustSetupOptions = {}): void {
  const enabled = options.enabled ?? REQUIRE_TRUST;
  if (!enabled) {
    return;
  }
  const registry = new TrustRegistry(options.trustedPaths ?? TRUSTED_PATHS, options.storePath ?? TRUST_STORE);
  const gate = new TrustGate(registry, server.server, enabled);
  installTrustGate(server, gate);
  registerTrustTools(server, gate);
}
