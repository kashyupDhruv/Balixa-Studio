import { useCallback, useEffect, useState } from 'react';
import { AdminPortal } from './components/AdminPortal';
import { BalixaLoadingScreen } from './components/BalixaLogo';
import { ErrorBoundary } from './components/ErrorBoundary';
import { LandingPage } from './components/LandingPage';
import { ForcePasswordChangeModal, LoginView, type AdminUser } from './components/LoginModal';
import { PublicCoursesView } from './components/PublicCoursesView';
import {
  PublicStandalonePage,
  VerifyCertificatePage,
  VerifyStudentIdPage,
} from './components/PublicVerificationAndPages';
import { StudentPortal } from './components/StudentPortal';
import { apiJson, setAuthToken } from './lib/api';
import {
  resolveActiveSession,
  signOutFirebase,
  subscribeAuthState,
} from './lib/firebase/authService';
import type {
  AdditionalCourseItem,
  BranchItem,
  CourseItem,
  GalleryItem,
  InstituteSiteConfig,
  PublicShowcaseProject,
  StudentProfile,
} from './shared/types';

export type AppRoute =
  | 'landing'
  | 'courses_index'
  | 'course_detail'
  | 'verify_student'
  | 'verify_certificate'
  | 'public_about'
  | 'public_admissions'
  | 'public_gallery'
  | 'public_contact'
  | 'login'
  | 'student'
  | 'admin';

export interface PublicSiteData {
  site: InstituteSiteConfig;
  additionalCourses: AdditionalCourseItem[];
  branches: BranchItem[];
  gallery: GalleryItem[];
  stats: {
    active_students: number;
    total_students: number;
    main_courses_count: number;
    additional_courses_count: number;
    approved_projects_count: number;
    issued_certificates_count: number;
    active_batches_count: number;
    branches_count: number;
  };
}

function parsePublicRouteFromLocation(): {
  route: AppRoute;
  courseSlug: string | null;
  verifyToken: string | null;
  loginTab: 'student' | 'admin';
} {
  if (typeof window === 'undefined') {
    return { route: 'landing', courseSlug: null, verifyToken: null, loginTab: 'student' };
  }
  const path = window.location.pathname.toLowerCase().replace(/\/+$/, '') || '/';
  if (path === '/admin/login') {
    return { route: 'login', courseSlug: null, verifyToken: null, loginTab: 'admin' };
  }
  if (path === '/student/login') {
    return { route: 'login', courseSlug: null, verifyToken: null, loginTab: 'student' };
  }
  if (path === '/courses') {
    return { route: 'courses_index', courseSlug: null, verifyToken: null, loginTab: 'student' };
  }
  if (path.startsWith('/courses/')) {
    const slug = decodeURIComponent(path.slice('/courses/'.length)).split('/')[0];
    if (slug) {
      return { route: 'course_detail', courseSlug: slug, verifyToken: null, loginTab: 'student' };
    }
  }
  if (path.startsWith('/verify/student/')) {
    const rawToken = window.location.pathname.slice('/verify/student/'.length).split('/')[0];
    return { route: 'verify_student', courseSlug: null, verifyToken: decodeURIComponent(rawToken || ''), loginTab: 'student' };
  }
  if (path === '/verify/certificate') {
    return { route: 'verify_certificate', courseSlug: null, verifyToken: null, loginTab: 'student' };
  }
  if (path === '/about') {
    return { route: 'public_about', courseSlug: null, verifyToken: null, loginTab: 'student' };
  }
  if (path === '/admissions') {
    return { route: 'public_admissions', courseSlug: null, verifyToken: null, loginTab: 'student' };
  }
  if (path === '/gallery') {
    return { route: 'public_gallery', courseSlug: null, verifyToken: null, loginTab: 'student' };
  }
  if (path === '/contact') {
    return { route: 'public_contact', courseSlug: null, verifyToken: null, loginTab: 'student' };
  }
  return { route: 'landing', courseSlug: null, verifyToken: null, loginTab: 'student' };
}

export default function App() {
  const skipSplash =
    typeof window !== 'undefined' &&
    new URLSearchParams(window.location.search).get('autostart') === '1';

  const initialParsed = parsePublicRouteFromLocation();

  const [booting, setBooting] = useState(!skipSplash && initialParsed.route === 'landing');
  const [route, setRoute] = useState<AppRoute>(initialParsed.route);
  const [activeCourseSlug, setActiveCourseSlug] = useState<string | null>(initialParsed.courseSlug);
  const [verifyToken, setVerifyToken] = useState<string | null>(initialParsed.verifyToken);
  const [loginTab, setLoginTab] = useState<'student' | 'admin'>(initialParsed.loginTab);

  const [courses, setCourses] = useState<CourseItem[]>([]);
  const [showcase, setShowcase] = useState<PublicShowcaseProject[]>([]);
  const [siteData, setSiteData] = useState<PublicSiteData | null>(null);
  const [loadingPublic, setLoadingPublic] = useState(true);

  const [studentUser, setStudentUser] = useState<StudentProfile | null>(null);
  const [adminUser, setAdminUser] = useState<AdminUser | null>(null);

  const [toast, setToast] = useState<{ text: string; type: 'ok' | 'err' } | null>(null);

  const notify = useCallback((text: string, type: 'ok' | 'err' = 'ok') => {
    setToast({ text, type });
    setTimeout(() => {
      setToast((curr) => (curr?.text === text ? null : curr));
    }, 4200);
  }, []);

  const syncUrlPath = useCallback((nextPath: string, push = true) => {
    if (typeof window !== 'undefined' && window.location.pathname !== nextPath) {
      if (push) {
        window.history.pushState(null, '', `${nextPath}${window.location.search}`);
      } else {
        window.history.replaceState(null, '', `${nextPath}${window.location.search}`);
      }
    }
  }, []);

  const navigatePublic = useCallback(
    (nextPath: string) => {
      const clean = nextPath || '/';
      if (clean === '/') {
        setRoute('landing');
        setActiveCourseSlug(null);
        setVerifyToken(null);
        syncUrlPath('/');
      } else if (clean === '/courses') {
        setRoute('courses_index');
        setActiveCourseSlug(null);
        syncUrlPath('/courses');
      } else if (clean.startsWith('/courses/')) {
        setRoute('course_detail');
        setActiveCourseSlug(clean.slice('/courses/'.length));
        syncUrlPath(clean);
      } else if (clean === '/verify/certificate') {
        setRoute('verify_certificate');
        syncUrlPath('/verify/certificate');
      } else if (clean === '/about') {
        setRoute('public_about');
        syncUrlPath('/about');
      } else if (clean === '/admissions') {
        setRoute('public_admissions');
        syncUrlPath('/admissions');
      } else if (clean === '/gallery') {
        setRoute('public_gallery');
        syncUrlPath('/gallery');
      } else if (clean === '/contact') {
        setRoute('public_contact');
        syncUrlPath('/contact');
      }
      window.scrollTo({ top: 0, behavior: 'smooth' });
    },
    [syncUrlPath]
  );

  useEffect(() => {
    const onPopState = () => {
      const parsed = parsePublicRouteFromLocation();
      if (!studentUser && !adminUser) {
        setRoute(parsed.route);
        setActiveCourseSlug(parsed.courseSlug);
        setVerifyToken(parsed.verifyToken);
        setLoginTab(parsed.loginTab);
      }
    };
    window.addEventListener('popstate', onPopState);
    return () => window.removeEventListener('popstate', onPopState);
  }, [studentUser, adminUser]);

  const loadPublicLanding = useCallback(async () => {
    setLoadingPublic(true);
    try {
      const [landingRes, siteRes] = await Promise.all([
        apiJson<{ courses: CourseItem[]; showcase: PublicShowcaseProject[] }>('/api/public/landing', {
          token: null,
        }),
        apiJson<PublicSiteData>('/api/public/site', { token: null }).catch(() => null),
      ]);
      setCourses(landingRes.courses);
      setShowcase(landingRes.showcase);
      if (siteRes) setSiteData(siteRes);
    } catch {
      // keep existing state if transient
    } finally {
      setLoadingPublic(false);
    }
  }, []);

  useEffect(() => {
    loadPublicLanding();
    const isVerificationPath =
      initialParsed.route === 'verify_student' || initialParsed.route === 'verify_certificate';

    const unsubscribe = subscribeAuthState(async (fbUser) => {
      if (isVerificationPath) return;
      if (!fbUser) {
        setAuthToken(null);
        return;
      }
      try {
        const session = await resolveActiveSession(fbUser);
        if (!session) return;
        const idToken = await fbUser.getIdToken();
        setAuthToken(idToken);
        if (session.role === 'student') {
          setStudentUser(session.user as StudentProfile);
          setAdminUser(null);
          setRoute('student');
        } else {
          setAdminUser(session.user as AdminUser);
          setStudentUser(null);
          setRoute('admin');
        }
      } catch {
        setAuthToken(null);
      }
    });

    let splashTimer: ReturnType<typeof setTimeout> | undefined;
    if (!skipSplash && initialParsed.route === 'landing') {
      splashTimer = setTimeout(() => setBooting(false), 450);
    }

    return () => {
      unsubscribe();
      if (splashTimer) clearTimeout(splashTimer);
    };
  }, [loadPublicLanding, skipSplash, initialParsed.route]);

  const handleLogout = async () => {
    try {
      await signOutFirebase();
    } catch {
      // ensure local UI session clears even if offline
    }
    setAuthToken(null);
    setStudentUser(null);
    setAdminUser(null);
    setRoute('landing');
    setActiveCourseSlug(null);
    syncUrlPath('/', false);
    loadPublicLanding();
    notify('Signed out safely.', 'ok');
  };

  if (booting) {
    return <BalixaLoadingScreen />;
  }

  return (
    <ErrorBoundary fallbackTitle="Bright Future LMS encountered a rendering error">
      <>
      {route === 'landing' && (
        <LandingPage
          courses={courses}
          showcase={showcase}
          siteData={siteData}
          loading={loadingPublic}
          onNavigate={navigatePublic}
          onOpenPublicCourses={() => navigatePublic('/courses')}
          onOpenCoursePage={(slug) => navigatePublic(`/courses/${slug}`)}
          onOpenLogin={(initialTab = 'student') => {
            setLoginTab(initialTab);
            setRoute('login');
            syncUrlPath(initialTab === 'admin' ? '/admin/login' : '/student/login');
          }}
        />
      )}

      {(route === 'courses_index' || route === 'course_detail') && (
        <PublicCoursesView
          courseSlug={route === 'course_detail' ? activeCourseSlug : null}
          additionalCourses={siteData?.additionalCourses || []}
          onNavigateHome={() => navigatePublic('/')}
          onNavigateCoursesIndex={() => navigatePublic('/courses')}
          onNavigateCourseSlug={(slug) => navigatePublic(`/courses/${slug}`)}
          onNavigate={navigatePublic}
          onOpenLogin={(initialTab = 'student') => {
            setLoginTab(initialTab);
            setRoute('login');
            syncUrlPath(initialTab === 'admin' ? '/admin/login' : '/student/login');
          }}
        />
      )}

      {route === 'verify_student' && (
        <VerifyStudentIdPage
          token={verifyToken || ''}
          onNavigate={navigatePublic}
          onOpenLogin={(tab = 'student') => {
            setLoginTab(tab);
            setRoute('login');
            syncUrlPath(tab === 'admin' ? '/admin/login' : '/student/login');
          }}
        />
      )}

      {route === 'verify_certificate' && (
        <VerifyCertificatePage
          onNavigate={navigatePublic}
          onOpenLogin={(tab = 'student') => {
            setLoginTab(tab);
            setRoute('login');
            syncUrlPath(tab === 'admin' ? '/admin/login' : '/student/login');
          }}
        />
      )}

      {(route === 'public_about' ||
        route === 'public_admissions' ||
        route === 'public_gallery' ||
        route === 'public_contact') && (
        <PublicStandalonePage
          page={
            route === 'public_about'
              ? 'about'
              : route === 'public_admissions'
                ? 'admissions'
                : route === 'public_gallery'
                  ? 'gallery'
                  : 'contact'
          }
          courses={courses}
          siteData={siteData}
          onNavigate={navigatePublic}
          onOpenLogin={(tab = 'student') => {
            setLoginTab(tab);
            setRoute('login');
            syncUrlPath(tab === 'admin' ? '/admin/login' : '/student/login');
          }}
        />
      )}

      {route === 'login' && (
        <LoginView
          initialTab={loginTab}
          onBack={() => navigatePublic('/')}
          onStudentSuccess={(token, student) => {
            setAuthToken(token);
            setStudentUser(student);
            setAdminUser(null);
            setRoute('student');
            syncUrlPath('/', false);
          }}
          onAdminSuccess={(token, admin) => {
            setAuthToken(token);
            setAdminUser(admin);
            setStudentUser(null);
            setRoute('admin');
            syncUrlPath('/', false);
          }}
        />
      )}

      {route === 'student' &&
        studentUser &&
        (studentUser.must_change_password === 1 ? (
          <ForcePasswordChangeModal
            studentId={studentUser.student_id}
            onCompleted={() => {
              setStudentUser((prev) => (prev ? { ...prev, must_change_password: 0 } : prev));
              notify('Password updated. Welcome to Bright Future Computer Training Centre.', 'ok');
            }}
            onLogout={handleLogout}
          />
        ) : (
          <StudentPortal onLogout={handleLogout} onNotify={notify} />
        ))}

      {route === 'admin' && adminUser && (
        <AdminPortal
          admin={adminUser}
          courses={courses}
          onCoursesChanged={loadPublicLanding}
          onLogout={handleLogout}
          onNotify={notify}
        />
      )}

      {toast && (
        <div
          role="status"
          aria-live="polite"
          className={`fixed bottom-5 right-5 z-50 max-w-sm px-4 py-3 rounded-2xl liquid-glass-floating bx-panel-enter text-xs font-medium flex items-center gap-2.5 shadow-lg ${
            toast.type === 'err'
              ? 'border-red-300 text-red-900 bg-red-50/95'
              : 'border-[#142B50]/20 text-[#142B50] bg-white/95'
          }`}
        >
          <span
            aria-hidden="true"
            className={`w-2 h-2 rounded-full shrink-0 ${
              toast.type === 'err' ? 'bg-red-600' : 'bg-[#D6AD55]'
            }`}
          />
          <span>{toast.text}</span>
        </div>
      )}
      </>
    </ErrorBoundary>
  );
}
