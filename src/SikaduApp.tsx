import { useCallback, useEffect, useState } from 'react';
import { Loader2 } from 'lucide-react';
import {
  VALID_SIKADU_ADMIN_TABS,
  type SikaduAdminTab,
} from './components/sikadu/SikaduAdminPanel.tsx';
import { SikaduLoginPage } from './components/sikadu/SikaduLoginPage.tsx';
import { SikaduPortal } from './components/sikadu/SikaduPortal.tsx';
import type { SikaduUser } from './types.ts';
import { api } from './utils/api.ts';
import {
  getCurrentAppRoutePath,
  pushAppRoute,
  replaceAppRoute,
} from './utils/appPaths.ts';
import { subscribePublicSchoolLogo } from './utils/firestoreSync.ts';
import { SIKADU_COOKIE_AUTH_TOKEN, sikaduApi } from './utils/sikaduApi.ts';

function parseSikaduTab(pathname: string): SikaduAdminTab {
  const normalized = pathname.replace(/\.html$/i, '').replace(/\/+$/, '');
  if (normalized === '/sikadu' || !normalized.startsWith('/sikadu/')) {
    return 'akun';
  }
  const segment = normalized
    .slice('/sikadu'.length)
    .replace(/^\/+/, '')
    .split('/')[0] as SikaduAdminTab;
  return VALID_SIKADU_ADMIN_TABS.includes(segment) ? segment : 'akun';
}

function tabToSikaduPath(tab: SikaduAdminTab): string {
  return tab === 'akun' ? '/sikadu' : `/sikadu/${tab}`;
}

export default function SikaduApp() {
  const [sikaduToken, setSikaduToken] = useState<string>('');
  const [sikaduUser, setSikaduUser] = useState<SikaduUser | null>(null);
  const [restoringSession, setRestoringSession] = useState(true);
  const [adminTab, setAdminTab] = useState<SikaduAdminTab>(() =>
    parseSikaduTab(getCurrentAppRoutePath()),
  );
  const [schoolLogo, setSchoolLogo] = useState<string | null>(null);

  useEffect(() => {
    document.title = 'SIKADU · SMP Negeri 1 Ngawen';

    const onPopState = () => {
      setAdminTab(parseSikaduTab(getCurrentAppRoutePath()));
    };
    window.addEventListener('popstate', onPopState);
    return () => window.removeEventListener('popstate', onPopState);
  }, []);

  useEffect(() => {
    let active = true;
    api
      .getPublicLogo()
      .then((res) => {
        if (active && res.success) {
          setSchoolLogo(res.logoData ?? null);
        }
      })
      .catch(() => {
        // ignore logo fetch failure
      });
    const unsubscribe = subscribePublicSchoolLogo((cloudLogo) => {
      setSchoolLogo(cloudLogo);
    });

    sikaduApi
      .checkSession()
      .then((res) => {
        if (!active) return;
        if (res.success && res.user) {
          setSikaduToken(SIKADU_COOKIE_AUTH_TOKEN);
          setSikaduUser(res.user);
        }
      })
      .catch(() => {
        // no active session cookie
      })
      .finally(() => {
        if (active) setRestoringSession(false);
      });

    return () => {
      active = false;
      unsubscribe();
    };
  }, []);

  const handleSelectAdminTab = useCallback((tab: SikaduAdminTab) => {
    setAdminTab(tab);
    pushAppRoute(tabToSikaduPath(tab));
  }, []);

  const handleAuthenticated = useCallback(
    (token: string, user: SikaduUser) => {
      setSikaduToken(token);
      setSikaduUser(user);
      const targetPath = user.role === 'Admin' ? tabToSikaduPath(adminTab) : '/sikadu';
      replaceAppRoute(targetPath);
    },
    [adminTab],
  );

  const handleLogout = useCallback(() => {
    void sikaduApi.logout().catch(() => {
      // ignore network error while clearing cookie
    });
    setSikaduToken('');
    setSikaduUser(null);
    setAdminTab('akun');
    replaceAppRoute('/sikadu');
  }, []);

  if (restoringSession) {
    return (
      <div className="min-h-dvh w-full bg-slate-100 text-slate-600 flex items-center justify-center gap-2 text-xs">
        <Loader2 className="w-4 h-4 animate-spin text-blue-600" />
        <span>Memuat portal SIKADU...</span>
      </div>
    );
  }

  if (!sikaduToken || !sikaduUser) {
    return (
      <SikaduLoginPage
        schoolLogo={schoolLogo}
        onAuthenticated={handleAuthenticated}
      />
    );
  }

  return (
    <SikaduPortal
      token={sikaduToken}
      user={sikaduUser}
      adminTab={adminTab}
      schoolLogo={schoolLogo}
      onLogoChange={setSchoolLogo}
      onSelectAdminTab={handleSelectAdminTab}
      onLogout={handleLogout}
    />
  );
}
