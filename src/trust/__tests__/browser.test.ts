import { describe, expect, it, vi } from 'vitest';
import { browserApproval } from '../browser.js';

async function startApproval(timeoutMs = 1000, repoPath = '/repo') {
  let resolveUrl!: (url: string) => void;
  const urlPromise = new Promise<string>(resolve => {
    resolveUrl = resolve;
  });
  const decision = browserApproval(repoPath, {
    timeoutMs,
    openUrl: vi.fn(),
    log: resolveUrl,
  });
  return { decision, url: await urlPromise };
}

function postDecision(url: string, action: string, nonce: string): Promise<Response> {
  return fetch(new URL(action, url), {
    method: 'POST',
    headers: {
      'X-Trust-Nonce': nonce,
      Origin: new URL(url).origin,
    },
  });
}

describe('browserApproval', () => {
  it('approves for the session', async () => {
    const { decision, url } = await startApproval();
    const nonce = new URL(url).searchParams.get('nonce')!;
    const page = await fetch(url);
    expect(await page.text()).toContain('/repo');

    const response = await postDecision(url, '/trust', nonce);
    expect(await response.text()).toContain('You can now close this page');
    await expect(decision).resolves.toBe('session');
  });

  it('denies cancellation', async () => {
    const { decision, url } = await startApproval();
    const nonce = new URL(url).searchParams.get('nonce')!;

    const response = await postDecision(url, '/cancel', nonce);
    expect(await response.text()).toContain('You can now close this page');
    await expect(decision).resolves.toBe('denied');
  });

  it('fails closed on timeout', async () => {
    const { decision } = await startApproval(25);
    await expect(decision).resolves.toBe('denied');
  });

  it('rejects an invalid nonce without ending the approval', async () => {
    const { decision, url } = await startApproval();
    const nonce = new URL(url).searchParams.get('nonce')!;

    const invalid = await postDecision(url, '/trust', 'wrong');
    expect(invalid.status).toBe(403);
    await postDecision(url, '/trust', nonce);
    await expect(decision).resolves.toBe('session');
  });

  it('renders a self-contained styled approval card', async () => {
    const { decision, url } = await startApproval(1000, '/repo/<unsafe>&');
    const nonce = new URL(url).searchParams.get('nonce')!;
    const response = await fetch(url);
    const html = await response.text();

    expect(html).toContain('<style>');
    expect(html).toContain('<svg');
    expect(html).toContain('/repo/&lt;unsafe&gt;&amp;');
    expect(html).not.toContain('/repo/<unsafe>&');

    await postDecision(url, '/cancel', nonce);
    await expect(decision).resolves.toBe('denied');
  });

  it('includes the repository path on the result page', async () => {
    const { decision, url } = await startApproval(1000, '/repo/<unsafe>&');
    const nonce = new URL(url).searchParams.get('nonce')!;
    const response = await postDecision(url, '/trust', nonce);
    const html = await response.text();

    expect(html).toContain('/repo/&lt;unsafe&gt;&amp;');
    expect(html).not.toContain('/repo/<unsafe>&');
    await expect(decision).resolves.toBe('session');
  });
});
