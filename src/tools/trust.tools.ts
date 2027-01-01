import type { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js';
import { z } from 'zod';
import { resolveRepoPath } from '../config.js';
import { RepoPathSchema, ResponseFormatSchema } from '../schemas/index.js';
import { renderMarkdownData } from './render.js';
import { buildToolError } from '../utils/error-response.js';
import { TrustRequiredError, trustRequiredResult, type TrustGate } from '../trust/gate.js';

/** Registered actions for git_trust. */
type TrustAction = 'status' | 'list' | 'request' | 'revoke';

/** Renders trusted repository paths as Markdown bullets. */
function pathsMarkdown(paths: readonly string[]): string {
  return paths.length === 0 ? 'No trusted repositories.\n' : paths.map(repoPath => '- ' + repoPath).join('\n') + '\n';
}

/** Builds the shared success response for a trust result. */
function respond(markdown: string, result: Record<string, unknown>, format: 'markdown' | 'json') {
  return {
    content: [{ type: 'text' as const, text: renderMarkdownData(markdown, result, format) }],
    structuredContent: result,
  };
}

/** Registers the git_trust tool with its status, list, request, and revoke actions. */
export function registerTrustTools(server: McpServer, gate: TrustGate): void {
  server.registerTool(
    'git_trust',
    {
      title: 'Git Repository Trust',
      description: 'Inspect, request, or revoke repository trust.',
      inputSchema: {
        action: z.enum(['status', 'list', 'request', 'revoke']).default('status'),
        repo_path: RepoPathSchema,
        response_format: ResponseFormatSchema,
      },
      annotations: {
        readOnlyHint: false,
        idempotentHint: false,
        destructiveHint: true,
        openWorldHint: false,
      },
    },
    async ({
      action,
      repo_path,
      response_format = 'markdown',
    }: {
      action: TrustAction;
      repo_path?: string;
      response_format: 'markdown' | 'json';
    }) => {
      try {
        switch (action) {
          case 'status': {
            const trustedPaths = gate.list();
            const result = { enabled: true, trustedPaths };
            const markdown = 'Trust enforcement: enabled\n\nTrusted repositories:\n' + pathsMarkdown(trustedPaths);
            return respond(markdown, result, response_format);
          }
          case 'list': {
            const trustedPaths = gate.list();
            const result = { trustedPaths };
            const markdown = 'Trusted repositories:\n' + pathsMarkdown(trustedPaths);
            return respond(markdown, result, response_format);
          }
          case 'request': {
            const repoPath = resolveRepoPath(repo_path);
            await gate.request(repoPath);
            const result = { trusted: true };
            const markdown = 'Repository trust granted.\n\n- ' + repoPath + '\n';
            return respond(markdown, result, response_format);
          }
          case 'revoke': {
            const revocation = gate.revoke(resolveRepoPath(repo_path));
            const result = {
              revoked: !revocation.stillTrusted,
              repoPath: revocation.repoPath,
              stillTrusted: revocation.stillTrusted,
            };
            const markdown = revocation.stillTrusted
              ? 'Repository trust was not fully revoked.\n\n' +
                'The repository is still trusted by another grant (a configured path or a parent grant): ' +
                revocation.repoPath +
                '\n'
              : 'Repository trust revoked.\n\n- ' + revocation.repoPath + '\n';
            return respond(markdown, result, response_format);
          }
          default:
            throw new Error('Unknown trust action');
        }
      } catch (error) {
        if (error instanceof TrustRequiredError) {
          return trustRequiredResult(error);
        }
        return buildToolError(error);
      }
    },
  );
}
