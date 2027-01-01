import { randomBytes } from 'node:crypto';
import { chmodSync, existsSync, mkdirSync, readFileSync, realpathSync, renameSync, writeFileSync } from 'node:fs';
import path from 'node:path';

export type TrustScope = 'session' | 'always';

function canonicalize(repoPath: string): string {
  return realpathSync(path.resolve(repoPath));
}

function canonicalizeIfExists(repoPath: string): string {
  const resolved = path.resolve(repoPath);
  return existsSync(resolved) ? realpathSync(resolved) : resolved;
}

function isWithin(root: string, candidate: string): boolean {
  const relative = path.relative(root, candidate);
  return relative === '' || (relative !== '..' && !relative.startsWith('..' + path.sep) && !path.isAbsolute(relative));
}

function readStore(storePath: string): Set<string> {
  try {
    const parsed: unknown = JSON.parse(readFileSync(storePath, 'utf8'));
    if (!Array.isArray(parsed)) {
      return new Set<string>();
    }
    if (!parsed.every(entry => typeof entry === 'string')) {
      return new Set<string>();
    }
    return new Set((parsed as string[]).map(canonicalizeIfExists));
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code !== 'ENOENT') {
      console.error('Could not read trust store: ' + (error instanceof Error ? error.message : String(error)));
    }
    return new Set<string>();
  }
}

function writeStore(storePath: string, paths: ReadonlySet<string>): void {
  mkdirSync(path.dirname(storePath), { recursive: true });
  const temporary = storePath + '.' + process.pid + '.' + randomBytes(6).toString('hex') + '.tmp';
  writeFileSync(temporary, JSON.stringify([...paths]), { mode: 0o600 });
  renameSync(temporary, storePath);
  chmodSync(storePath, 0o600);
}

export class TrustRegistry {
  private readonly trustedPaths: readonly string[];
  private readonly sessionPaths = new Set<string>();
  private readonly persistentPaths: Set<string>;

  constructor(
    trustedPaths: readonly string[] = [],
    private readonly storePath?: string,
  ) {
    this.trustedPaths = trustedPaths.map(canonicalizeIfExists);
    this.persistentPaths = storePath ? readStore(storePath) : new Set<string>();
  }

  isTrusted(repoPath: string): boolean {
    const resolved = path.resolve(repoPath);
    if (!existsSync(resolved)) {
      return false;
    }
    const candidate = canonicalize(resolved);
    return (
      this.trustedPaths.some(root => isWithin(root, candidate)) ||
      [...this.sessionPaths].some(root => isWithin(root, candidate)) ||
      [...this.persistentPaths].some(root => isWithin(root, candidate))
    );
  }

  trust(repoPath: string, scope: TrustScope): void {
    if (scope === 'always' && !this.storePath) {
      throw new Error('Persistent trust requires a store path');
    }
    const canonical = canonicalize(repoPath);
    this.sessionPaths.add(canonical);
    if (scope === 'always') {
      this.persistentPaths.add(canonical);
      if (this.storePath) {
        writeStore(this.storePath, this.persistentPaths);
      }
    }
  }

  revoke(repoPath: string): void {
    const canonical = canonicalize(repoPath);
    this.sessionPaths.delete(canonical);
    this.persistentPaths.delete(canonical);
    if (this.storePath) {
      writeStore(this.storePath, this.persistentPaths);
    }
  }

  list(): string[] {
    return [...new Set([...this.trustedPaths, ...this.sessionPaths, ...this.persistentPaths])];
  }
}
