import { execFile } from 'node:child_process';
import { randomBytes, timingSafeEqual } from 'node:crypto';
import http from 'node:http';
import type { ApprovalDecision } from './approval.js';

/** Options for the loopback browser approval fallback. */
export interface BrowserApprovalOptions {
  timeoutMs?: number;
  openUrl?: (url: string) => void | Promise<void>;
  log?: (message: string) => void;
}

/** Escapes text before it is inserted into the approval page. */
function escapeHtml(value: string): string {
  return value
    .replaceAll('&', '&amp;')
    .replaceAll('<', '&lt;')
    .replaceAll('>', '&gt;')
    .replaceAll(String.fromCharCode(34), '&quot;')
    .replaceAll(String.fromCharCode(39), '&#39;');
}

/** Renders the approval page shown in the browser. */
function page(repoPath: string, nonce: string): string {
  const safeRepoPath = escapeHtml(repoPath);
  const safeNonce = escapeHtml(nonce);
  return `<!doctype html>
<html lang="en">
<head>
  <meta charset="utf-8">
  <meta name="viewport" content="width=device-width, initial-scale=1">
  <title>git-mcp repository approval</title>
  <style>
    * { box-sizing: border-box; }
    body {
      margin: 0;
      min-height: 100vh;
      display: grid;
      place-items: center;
      padding: 24px;
      background: linear-gradient(135deg, #f8fafc 0%, #eef2ff 100%);
      color: #0f172a;
      font-family: Inter, ui-sans-serif, system-ui, -apple-system, BlinkMacSystemFont, "Segoe UI", sans-serif;
    }
    .card {
      width: min(100%, 560px);
      padding: 32px;
      background: #ffffff;
      border: 1px solid #e2e8f0;
      border-radius: 20px;
      box-shadow: 0 20px 50px rgba(15, 23, 42, 0.12);
    }
    .header { display: flex; align-items: center; gap: 14px; }
    .icon {
      width: 48px;
      height: 48px;
      flex: 0 0 48px;
      display: grid;
      place-items: center;
      color: #ea580c;
      background: #fff7ed;
      border: 1px solid #fed7aa;
      border-radius: 14px;
    }
    .icon svg { width: 26px; height: 26px; }
    .eyebrow {
      margin: 0;
      color: #64748b;
      font-size: 12px;
      font-weight: 700;
      letter-spacing: 0.08em;
      text-transform: uppercase;
    }
    h1 { margin: 4px 0 0; font-size: 24px; line-height: 1.2; }
    .description { margin: 24px 0 16px; color: #475569; font-size: 15px; line-height: 1.6; }
    .path-label { margin: 0 0 8px; color: #64748b; font-size: 12px; font-weight: 700; text-transform: uppercase; letter-spacing: 0.06em; }
    .path {
      display: flex;
      align-items: flex-start;
      gap: 10px;
      padding: 14px 16px;
      background: #f8fafc;
      border: 1px solid #e2e8f0;
      border-radius: 12px;
      color: #0f172a;
      font-family: ui-monospace, SFMono-Regular, Menlo, Consolas, monospace;
      font-size: 14px;
      line-height: 1.5;
      overflow-wrap: anywhere;
    }
    .path svg { width: 18px; height: 18px; flex: 0 0 18px; margin-top: 1px; color: #64748b; }
    .warning {
      display: flex;
      align-items: flex-start;
      gap: 10px;
      margin-top: 16px;
      padding: 14px 16px;
      background: #fffbeb;
      border: 1px solid #fde68a;
      border-radius: 12px;
      color: #92400e;
      font-size: 14px;
      line-height: 1.5;
    }
    .warning svg { width: 20px; height: 20px; flex: 0 0 20px; margin-top: 1px; }
    .warning strong { display: block; margin-bottom: 2px; }
    .actions { display: flex; flex-wrap: wrap; gap: 12px; margin-top: 24px; }
    .actions form { margin: 0; }
    .button {
      appearance: none;
      border: 0;
      border-radius: 10px;
      padding: 12px 18px;
      font: inherit;
      font-size: 14px;
      font-weight: 700;
      cursor: pointer;
      transition: background-color 120ms ease, border-color 120ms ease, transform 120ms ease;
    }
    .button:hover { transform: translateY(-1px); }
    .button:focus-visible { outline: 3px solid rgba(37, 99, 235, 0.35); outline-offset: 2px; }
    .primary { color: #ffffff; background: #2563eb; }
    .primary:hover { background: #1d4ed8; }
    .secondary { color: #334155; background: #ffffff; border: 1px solid #cbd5e1; }
    .secondary:hover { background: #f8fafc; }
    .footnote { margin: 18px 0 0; color: #94a3b8; font-size: 12px; line-height: 1.5; }
    @media (max-width: 480px) {
      body { padding: 16px; }
      .card { padding: 24px; border-radius: 16px; }
      .actions, .actions form, .button { width: 100%; }
    }
  </style>
</head>
<body>
  <main class="card">
    <header class="header">
      <div class="icon" aria-hidden="true">
        <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round">
          <circle cx="6" cy="5" r="2" />
          <circle cx="6" cy="19" r="2" />
          <circle cx="18" cy="7" r="2" />
          <path d="M6 7v10" />
          <path d="M18 9c0 4-4 5-8 5" />
        </svg>
      </div>
      <div>
        <p class="eyebrow">git-mcp security</p>
        <h1>Repository access approval</h1>
      </div>
    </header>

    <p class="description">An MCP client is requesting access to this local Git repository.</p>

    <p class="path-label">Repository</p>
    <div class="path">
      <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">
        <path d="M3 7a2 2 0 0 1 2-2h4l2 2h8a2 2 0 0 1 2 2v8a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2V7z" />
      </svg>
      <span>${safeRepoPath}</span>
    </div>

    <div class="warning" role="note">
      <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">
        <path d="M10.3 3.7L2.6 17a2 2 0 0 0 1.7 3h15.4a2 2 0 0 0 1.7-3L13.7 3.7a2 2 0 0 0-3.4 0z" />
        <path d="M12 9v4" />
        <path d="M12 17h.01" />
      </svg>
      <div>
        <strong>Repository hooks may execute.</strong>
        Only approve access if you trust this repository and its Git configuration.
      </div>
    </div>

    <div class="actions">
      <form method="post" action="/trust?nonce=${safeNonce}">
        <button class="button primary" type="submit">Approve for this session</button>
      </form>
      <form method="post" action="/cancel?nonce=${safeNonce}">
        <button class="button secondary" type="submit">Deny</button>
      </form>
    </div>
    <p class="footnote">Approval applies only to this git-mcp server session.</p>
  </main>
</body>
</html>`;
}

/** Accepts only loopback requests that carry the approval nonce. */
function validRequest(req: http.IncomingMessage, url: URL, nonce: string, port: number): boolean {
  const host = req.headers.host?.toLowerCase();
  if (host !== '127.0.0.1:' + port && host !== 'localhost:' + port) {
    return false;
  }
  const origin = req.headers.origin?.toLowerCase();
  if (origin && origin !== 'http://127.0.0.1:' + port && origin !== 'http://localhost:' + port) {
    return false;
  }
  const received = req.headers['x-trust-nonce'] ?? url.searchParams.get('nonce');
  if (typeof received !== 'string') {
    return false;
  }
  const expectedBuffer = Buffer.from(nonce);
  const receivedBuffer = Buffer.from(received);
  return expectedBuffer.length === receivedBuffer.length && timingSafeEqual(expectedBuffer, receivedBuffer);
}

/** Opens the approval URL in the platform browser. */
function openBrowser(url: string): void {
  const command = process.platform === 'darwin' ? 'open' : process.platform === 'win32' ? 'cmd' : 'xdg-open';
  const args = process.platform === 'win32' ? ['/c', 'start', '', url] : [url];
  execFile(command, args, error => {
    if (error) {
      console.error('Could not open browser: ' + error.message);
    }
  });
}

/** Renders the page shown after a decision. */
function resultPage(approved: boolean, repoPath: string): string {
  const title = approved ? 'Repository access approved' : 'Repository access denied';
  const detail = approved
    ? 'The repository is trusted for this git-mcp server session.'
    : 'The repository access request was denied.';
  const safeRepoPath = escapeHtml(repoPath);
  return `<!doctype html>
<html lang="en">
<head>
  <meta charset="utf-8">
  <meta name="viewport" content="width=device-width, initial-scale=1">
  <title>${title}</title>
  <style>
    * { box-sizing: border-box; }
    body {
      margin: 0;
      min-height: 100vh;
      display: grid;
      place-items: center;
      padding: 24px;
      background: linear-gradient(135deg, #f8fafc 0%, #eef2ff 100%);
      color: #0f172a;
      font-family: Inter, ui-sans-serif, system-ui, -apple-system, BlinkMacSystemFont, "Segoe UI", sans-serif;
    }
    .card {
      width: min(100%, 480px);
      padding: 32px;
      text-align: center;
      background: #ffffff;
      border: 1px solid #e2e8f0;
      border-radius: 20px;
      box-shadow: 0 20px 50px rgba(15, 23, 42, 0.12);
    }
    .icon {
      width: 48px;
      height: 48px;
      margin: 0 auto 18px;
      display: grid;
      place-items: center;
      color: #ea580c;
      background: #fff7ed;
      border: 1px solid #fed7aa;
      border-radius: 14px;
    }
    .icon svg { width: 26px; height: 26px; }
    h1 { margin: 0 0 12px; font-size: 24px; line-height: 1.2; }
    p { margin: 8px 0; color: #475569; font-size: 15px; line-height: 1.6; }
    .repository {
      margin-top: 18px;
      padding: 12px 14px;
      background: #f8fafc;
      border: 1px solid #e2e8f0;
      border-radius: 10px;
      font-family: ui-monospace, SFMono-Regular, Menlo, Consolas, monospace;
      font-size: 13px;
      overflow-wrap: anywhere;
    }
    .repository span {
      display: block;
      margin-bottom: 4px;
      color: #64748b;
      font-family: Inter, ui-sans-serif, system-ui, sans-serif;
      font-size: 11px;
      font-weight: 700;
      letter-spacing: 0.06em;
      text-transform: uppercase;
    }
    .repository code { color: #0f172a; }
    .close { color: #0f172a; font-weight: 700; }
  </style>
</head>
<body>
  <main class="card">
    <div class="icon" aria-hidden="true">
      <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round">
        <circle cx="6" cy="5" r="2" />
        <circle cx="6" cy="19" r="2" />
        <circle cx="18" cy="7" r="2" />
        <path d="M6 7v10" />
        <path d="M18 9c0 4-4 5-8 5" />
      </svg>
    </div>
    <h1>${title}</h1>
    <p>${detail}</p>
    <p class="repository"><span>Repository</span><code>${safeRepoPath}</code></p>
    <p class="close">You can now close this page.</p>
  </main>
</body>
</html>`;
}

/** Prompts for approval on a loopback page and denies on timeout or invalid requests. */
export async function browserApproval(
  repoPath: string,
  options: BrowserApprovalOptions = {},
): Promise<ApprovalDecision> {
  const timeoutMs = options.timeoutMs ?? 120000;
  const openUrl = options.openUrl ?? openBrowser;
  const log = options.log ?? (message => console.error(message));
  const nonce = randomBytes(32).toString('hex');
  let resolveDecision!: (decision: ApprovalDecision) => void;
  const decision = new Promise<ApprovalDecision>(resolve => {
    resolveDecision = resolve;
  });
  const server = http.createServer((req, res) => {
    const url = new URL(req.url ?? '/', 'http://127.0.0.1');
    if (req.method === 'GET' && url.pathname === '/') {
      res.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8', 'X-Frame-Options': 'DENY' });
      res.end(page(repoPath, nonce));
      return;
    }
    if (req.method === 'POST' && (url.pathname === '/trust' || url.pathname === '/cancel')) {
      const address = server.address();
      if (!address || typeof address === 'string' || !validRequest(req, url, nonce, address.port)) {
        res.writeHead(403);
        res.end();
        return;
      }
      const approved = url.pathname === '/trust';
      res.writeHead(approved ? 200 : 400, {
        'Content-Type': 'text/html; charset=utf-8',
        'X-Frame-Options': 'DENY',
      });
      res.end(resultPage(approved, repoPath));
      resolveDecision(approved ? 'session' : 'denied');
      return;
    }
    res.writeHead(404);
    res.end();
  });

  await new Promise<void>((resolve, reject) => {
    server.once('error', reject);
    server.listen(0, '127.0.0.1', () => resolve());
  });
  const address = server.address();
  if (!address || typeof address === 'string') {
    server.close();
    return 'denied';
  }
  const url = 'http://127.0.0.1:' + address.port + '/?nonce=' + nonce;
  log(url);
  try {
    await openUrl(url);
  } catch {
    // The printed URL remains available when browser launch fails.
  }
  const timer = setTimeout(() => resolveDecision('denied'), timeoutMs);
  try {
    return await decision;
  } finally {
    clearTimeout(timer);
    server.closeAllConnections();
    await new Promise<void>(resolve => server.close(() => resolve()));
  }
}
