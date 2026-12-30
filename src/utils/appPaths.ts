function normalizeBasePath(rawBase?: string): string {
  const trimmed = (rawBase ?? '/').trim();
  if (!trimmed || trimmed === '/') return '';
  return `/${trimmed.replace(/^\/+|\/+$/g, '')}`;
}

export const APP_BASE_PATH = normalizeBasePath(import.meta.env.BASE_URL);

export function isGitHubPagesHost(): boolean {
  if (typeof window === 'undefined') return false;
  return window.location.hostname.toLowerCase().endsWith('.github.io');
}

export function isSubpathStaticDeployment(): boolean {
  return APP_BASE_PATH !== '' || isGitHubPagesHost();
}

function sanitizeInternalRoute(raw: string): string {
  const trimmed = raw.trim();
  if (!trimmed.startsWith('/') || trimmed.startsWith('//')) return '/';
  return trimmed.replace(/\/+$/, '') || '/';
}

/**
 * Strip the Vite base path (e.g. `/repo-name`) and honor `?p=` redirect param
 * produced by `public/404.html` on GitHub Pages.
 */
export function getCurrentAppRoutePath(): string {
  if (typeof window === 'undefined') return '/';
  try {
    const params = new URLSearchParams(window.location.search);
    const redirected = params.get('p');
    if (redirected && redirected.startsWith('/') && !redirected.startsWith('//')) {
      return sanitizeInternalRoute(redirected);
    }
  } catch {
    // ignore malformed query strings
  }
  return stripBasePath(window.location.pathname);
}

export function stripBasePath(pathname: string): string {
  const clean = pathname || '/';
  if (APP_BASE_PATH && clean.startsWith(APP_BASE_PATH)) {
    const rest = clean.slice(APP_BASE_PATH.length);
    return rest.startsWith('/') ? rest : `/${rest}`;
  }
  return clean;
}

export function withBasePath(routePath: string): string {
  const clean = routePath.startsWith('/') ? routePath : `/${routePath}`;
  if (!APP_BASE_PATH) return clean;
  if (clean === '/') return `${APP_BASE_PATH}/`;
  return `${APP_BASE_PATH}${clean}`;
}

export function getPageHref(
  page: 'presensi' | 'admin-rekap' | 'sikadu' | 'admin-utama',
): string {
  if (isSubpathStaticDeployment()) {
    switch (page) {
      case 'presensi':
        return `${APP_BASE_PATH}/index.html`;
      case 'admin-rekap':
        return `${APP_BASE_PATH}/index.html?p=/admin/rekap`;
      case 'sikadu':
        return `${APP_BASE_PATH}/sikadu.html`;
      case 'admin-utama':
        return `${APP_BASE_PATH}/admin-utama.html`;
    }
  }

  switch (page) {
    case 'presensi':
      return '/presensi';
    case 'admin-rekap':
      return '/admin/rekap';
    case 'sikadu':
      return '/sikadu';
    case 'admin-utama':
      return '/admin-utama';
  }
}

export function getCurrentLocationPathEquals(routePath: string): boolean {
  if (typeof window === 'undefined') return true;
  return stripBasePath(window.location.pathname) === routePath;
}

export function replaceAppRoute(routePath: string): void {
  if (typeof window === 'undefined') return;
  const target = withBasePath(routePath);
  if (window.location.pathname !== target || window.location.search.includes('p=')) {
    window.history.replaceState(null, '', target);
  }
}

export function pushAppRoute(routePath: string): void {
  if (typeof window === 'undefined') return;
  const target = withBasePath(routePath);
  if (window.location.pathname !== target || window.location.search.includes('p=')) {
    window.history.pushState(null, '', target);
  }
}
