export type PageId = 'overview' | 'cases' | 'runs' | 'compare' | 'prep' | 'settings';

export const PAGE_IDS: readonly PageId[] = ['overview', 'cases', 'runs', 'compare', 'prep', 'settings'];

export interface Route {
  projectId: string | null;
  page: PageId;
  /** Selected run on the Runs page. */
  runId: string | null;
}

export const HOME: Route = { projectId: null, page: 'overview', runId: null };

function isPage(value: string | undefined): value is PageId {
  return value !== undefined && (PAGE_IDS as readonly string[]).includes(value);
}

/** `#/p/<projectId>/<page>[/<runId>]` → route; anything else is the projects home. */
export function parseHash(hash: string): Route {
  const parts = hash.replace(/^#\/?/u, '').split('/').filter(Boolean).map((part) => {
    try {
      return decodeURIComponent(part);
    } catch {
      return part;
    }
  });
  if (parts[0] !== 'p' || !parts[1]) return HOME;
  const page = isPage(parts[2]) ? parts[2] : 'overview';
  return { projectId: parts[1], page, runId: page === 'runs' ? parts[3] ?? null : null };
}

export function formatHash(route: Route): string {
  if (!route.projectId) return '#/';
  const base = `#/p/${encodeURIComponent(route.projectId)}/${route.page}`;
  return route.page === 'runs' && route.runId ? `${base}/${encodeURIComponent(route.runId)}` : base;
}

export type OpenRun = (runId: string, caseKey?: string) => void;
export type Navigate = (page: PageId) => void;
