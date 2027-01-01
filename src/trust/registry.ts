import { randomBytes } from 'node:crypto';
import { chmodSync, existsSync, mkdirSync, readFileSync, realpathSync, renameSync, writeFileSync } from 'node:fs';
import path from 'node:path';

/** Trust duration for a repository grant. */
export type TrustScope = 'session' | 'always';

/** Resolves an existing path to its canonical form. */
function canonicalize(repoPath: string): string {
  return realpathSync(path.resolve(repoPath));
}

/** Canonicalizes an existing path; otherwise resolves it without touching the filesystem. */
function canonicalizeIfExists(repoPath: string): string {
  const resolved = path.resolve(repoPath);
  return existsSync(resolved) ? realpathSync(resolved) : resolved;
}

/** Returns true when candidate is root itself or a descendant of root. */
function isWithin(root: string, candidate: string): boolean {
  const relative = path.relative(root, candidate);
  return relative === '' || (relative !== '..' && !relative.startsWith('..' + path.sep) && !path.isAbsolute(relative));
}

/** Reads persistent grants. A missing or malformed store yields an empty set. */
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

/** Writes persistent grants atomically with owner-only permissions. */
function writeStore(storePath: string, paths: ReadonlySet<string>): void {
  mkdirSync(path.dirname(storePath), { recursive: true });
  const temporary = storePath + '.' + process.pid + '.' + randomBytes(6).toString('hex') + '.tmp';
  writeFileSync(temporary, JSON.stringify([...paths]), { mode: 0o600 });
  renameSync(temporary, storePath);
  chmodSync(storePath, 0o600);
}

/** Tracks configured, session, and persistent repository grants. */
export class TrustRegistry {
  private readonly trustedPaths: readonly string[];
  private readonly sessionPaths = new Set<string>();
  private persistentPaths: Set<string>;

  constructor(
    trustedPaths: readonly string[] = [],
    private readonly storePath?: string,
  ) {
    this.trustedPaths = trustedPaths.map(canonicalizeIfExists);
    this.persistentPaths = storePath ? readStore(storePath) : new Set<string>();
  }

  /** True when repoPath is a trusted folder or a descendant of one. */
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

  /** Grants trust for the session, or persists it before updating memory. */
  trust(repoPath: string, scope: TrustScope): void {
    const canonical = canonicalize(repoPath);
    if (scope === 'always') {
      if (!this.storePath) {
        throw new Error('Persistent trust requires a store path');
      }
      const next = new Set(this.persistentPaths);
      next.add(canonical);
      writeStore(this.storePath, next);
      this.persistentPaths = next;
    }
    this.sessionPaths.add(canonical);
  }

  /** Removes grants for repoPath; configured paths stay trusted. */
  revoke(repoPath: string): void {
    const canonical = canonicalize(repoPath);
    const nextPersistent = new Set(this.persistentPaths);
    nextPersistent.delete(canonical);
    if (this.storePath && nextPersistent.size !== this.persistentPaths.size) {
      writeStore(this.storePath, nextPersistent);
      this.persistentPaths = nextPersistent;
    }
    this.sessionPaths.delete(canonical);
  }

  /** Lists configured, session, and persistent grants without duplicates. */
  list(): string[] {
    return [...new Set([...this.trustedPaths, ...this.sessionPaths, ...this.persistentPaths])];
  }
}
