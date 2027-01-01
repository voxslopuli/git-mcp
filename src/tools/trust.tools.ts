import type { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js';
import { z } from 'zod';
import { resolveRepoPath } from '../config.js';
import { RepoPathSchema } from '../schemas/index.js';
import { TrustRequiredError, trustRequiredResult, type TrustGate } from '../trust/gate.js';

type TrustAction = 'status' | 'list' | 'request' | 'revoke';

export function registerTrustTools(server: McpServer, gate: TrustGate): void {
  server.registerTool(
    'git_trust',
    {
      title: 'Git Repository Trust',
      description: 'Inspect, request, or revoke repository trust.',
      inputSchema: {
        action: z.enum(['status', 'list', 'request', 'revoke']).default('status'),
        repo_path: RepoPathSchema,
      },
      annotations: {
        readOnlyHint: false,
        idempotentHint: false,
        destructiveHint: true,
        openWorldHint: false,
      },
    },
    async ({ action, repo_path }: { action: TrustAction; repo_path?: string }) => {
      try {
        switch (action) {
          case 'status': {
            const result = { enabled: true, trustedPaths: gate.list() };
            return {
              content: [{ type: 'text', text: JSON.stringify(result, null, 2) }],
              structuredContent: result,
            };
          }
          case 'list': {
            const result = { trustedPaths: gate.list() };
            return {
              content: [{ type: 'text', text: JSON.stringify(result, null, 2) }],
              structuredContent: result,
            };
          }
          case 'request': {
            await gate.request(resolveRepoPath(repo_path));
            const result = { trusted: true };
            return {
              content: [{ type: 'text', text: JSON.stringify(result, null, 2) }],
              structuredContent: result,
            };
          }
          case 'revoke': {
            gate.revoke(resolveRepoPath(repo_path));
            const result = { revoked: true };
            return {
              content: [{ type: 'text', text: JSON.stringify(result, null, 2) }],
              structuredContent: result,
            };
          }
          default:
            throw new Error('Unknown trust action');
        }
      } catch (error) {
        if (error instanceof TrustRequiredError) {
          return trustRequiredResult(error);
        }
        throw error;
      }
    },
  );
}
