import type { Server } from '@modelcontextprotocol/sdk/server/index.js';
import { browserApproval } from './browser.js';

/** Server surface needed to ask the MCP client for approval. */
export type ApprovalServer = Pick<Server, 'getClientCapabilities' | 'elicitInput'>;
/** Approval outcome for a repository request. */
export type ApprovalDecision = 'session' | 'always' | 'denied';
/** Fallback used when MCP elicitation is unavailable. */
export type ApprovalFallback = (repoPath: string) => Promise<ApprovalDecision>;

/** Options for {@link requestApproval}. */
export interface ApprovalOptions {
  /** Fallback used when elicitation is unavailable. */
  fallback?: ApprovalFallback;
}

/** Asks the MCP client first, then falls back to the browser approval page. */
export async function requestApproval(
  repoPath: string,
  server: ApprovalServer,
  options: ApprovalOptions = {},
): Promise<ApprovalDecision> {
  if (server.getClientCapabilities()?.elicitation?.form) {
    try {
      const result = await server.elicitInput({
        message: 'Allow git-mcp to access ' + repoPath + '? Repository hooks may execute.',
        requestedSchema: {
          type: 'object',
          properties: {
            approve: { type: 'boolean', default: false },
            scope: {
              type: 'string',
              oneOf: [
                { const: 'session', title: 'This session' },
                { const: 'always', title: 'Always' },
              ],
            },
          },
          required: ['approve', 'scope'],
        },
      } as const);

      if (result.action === 'accept' && result.content?.approve === true) {
        return result.content.scope === 'always' ? 'always' : 'session';
      }
      return 'denied';
    } catch {
      // Use the supplied fallback when elicitation is unavailable or fails.
    }
  }

  return options.fallback ? options.fallback(repoPath) : browserApproval(repoPath);
}
