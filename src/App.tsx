import { useCallback, useEffect, useState } from 'react';
import { BalixaLoadingScreen } from './components/BalixaLogo';
import { AdminPortal } from './components/AdminPortal';
import { LandingPage } from './components/LandingPage';
import { ForcePasswordChangeModal, LoginView, type AdminUser } from './components/LoginModal';
import { PublicCoursesView } from './components/PublicCoursesView';
import { StudentPortal } from './components/StudentPortal';
import { apiJson, getAuthToken, setAuthToken } from './lib/api';
import type { CourseItem, PublicShowcaseProject, StudentProfile } from './shared/types';

type AppRoute = 'landing' | 'courses_index' | 'course_detail' | 'login' | 'student' | 'admin';

function parsePublicRouteFromLocation(): {
  route: AppRoute;
  courseSlug: string | null;
  loginTab: 'student' | 'admin';
} {
  if (typeof window === 'undefined') {
    return { route: 'landing', courseSlug: null, loginTab: 'student' };
  }
  const path = window.location.pathname.toLowerCase().replace(/\/+$/, '') || '/';
  if (path === '/admin/login') {
    return { route: 'login', courseSlug: null, loginTab: 'admin' };
  }
  if (path === '/student/login') {
    return { route: 'login', courseSlug: null, loginTab: 'student' };
  }
  if (path === '/courses') {
    return { route: 'courses_index', courseSlug: null, loginTab: 'student' };
  }
  if (path.startsWith('/courses/')) {
    const slug = decodeURIComponent(path.slice('/courses/'.length)).split('/')[0];
    if (slug) {
      return { route: 'course_detail', courseSlug: slug, loginTab: 'student' };
    }
  }
  return { route: 'landing', courseSlug: null, loginTab: 'student' };
}

export default function App() {
  const skipSplash =
    typeof window !== 'undefined' &&
    new URLSearchParams(window.location.search).get('autostart') === '1';

  const initialParsed = parsePublicRouteFromLocation();

  const [booting, setBooting] = useState(!skipSplash && initialParsed.route === 'landing');
  const [route, setRoute] = useState<AppRoute>(initialParsed.route);
  const [activeCourseSlug, setActiveCourseSlug] = useState<string | null>(initialParsed.courseSlug);
  const [loginTab, setLoginTab] = useState<'student' | 'admin'>(initialParsed.loginTab);

  const [courses, setCourses] = useState<CourseItem[]>([]);
  const [showcase, setShowcase] = useState<PublicShowcaseProject[]>([]);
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

  useEffect(() => {
    const onPopState = () => {
      const parsed = parsePublicRouteFromLocation();
      if (!studentUser && !adminUser) {
        setRoute(parsed.route);
        setActiveCourseSlug(parsed.courseSlug);
        setLoginTab(parsed.loginTab);
      }
    };
    window.addEventListener('popstate', onPopState);
    return () => window.removeEventListener('popstate', onPopState);
  }, [studentUser, adminUser]);

  const loadPublicLanding = useCallback(async () => {
    setLoadingPublic(true);
    try {
      const res = await apiJson<{ courses: CourseItem[]; showcase: PublicShowcaseProject[] }>(
        '/api/public/landing',
        { token: null }
      );
      setCourses(res.courses);
      setShowcase(res.showcase);
    } catch {
      // keep existing state if transient
    } finally {
      setLoadingPublic(false);
    }
  }, []);

  useEffect(() => {
    loadPublicLanding();
    const storedToken = getAuthToken();
    if (storedToken) {
      apiJson<{ role: 'student' | 'admin'; user: StudentProfile | AdminUser }>('/api/auth/me')
        .then((res) => {
          if (res.role === 'student') {
            setStudentUser(res.user as StudentProfile);
            setAdminUser(null);
            setRoute('student');
          } else if (res.role === 'admin') {
            setAdminUser(res.user as AdminUser);
            setStudentUser(null);
            setRoute('admin');
          }
        })
        .catch(() => {
          setAuthToken(null);
        });
    }
    if (!skipSplash && initialParsed.route === 'landing') {
      const t = setTimeout(() => setBooting(false), 550);
      return () => clearTimeout(t);
    }
  }, [loadPublicLanding, skipSplash, initialParsed.route]);

  const handleLogout = () => {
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
    <>
      {route === 'landing' && (
        <LandingPage
          courses={courses}
          showcase={showcase}
          loading={loadingPublic}
          onOpenPublicCourses={() => {
            setActiveCourseSlug(null);
            setRoute('courses_index');
            syncUrlPath('/courses');
            window.scrollTo({ top: 0, behavior: 'smooth' });
          }}
          onOpenCoursePage={(slug) => {
            setActiveCourseSlug(slug);
            setRoute('course_detail');
            syncUrlPath(`/courses/${slug}`);
            window.scrollTo({ top: 0, behavior: 'smooth' });
          }}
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
          onNavigateHome={() => {
            setActiveCourseSlug(null);
            setRoute('landing');
            syncUrlPath('/');
            window.scrollTo({ top: 0, behavior: 'smooth' });
          }}
          onNavigateCoursesIndex={() => {
            setActiveCourseSlug(null);
            setRoute('courses_index');
            syncUrlPath('/courses');
            window.scrollTo({ top: 0, behavior: 'smooth' });
          }}
          onNavigateCourseSlug={(slug) => {
            setActiveCourseSlug(slug);
            setRoute('course_detail');
            syncUrlPath(`/courses/${slug}`);
            window.scrollTo({ top: 0, behavior: 'smooth' });
          }}
          onOpenLogin={(initialTab = 'student') => {
            setLoginTab(initialTab);
            setRoute('login');
            syncUrlPath(initialTab === 'admin' ? '/admin/login' : '/student/login');
          }}
        />
      )}

      {route === 'login' && (
        <LoginView
          initialTab={loginTab}
          onBack={() => {
            setRoute('landing');
            setActiveCourseSlug(null);
            syncUrlPath('/');
          }}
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

      {route === 'student' && studentUser && (
        studentUser.must_change_password === 1 ? (
          <ForcePasswordChangeModal
            studentId={studentUser.student_id}
            onCompleted={() => {
              setStudentUser((prev) => (prev ? { ...prev, must_change_password: 0 } : prev));
              notify('Password updated. Welcome to BALIXA STUDIO.', 'ok');
            }}
            onLogout={handleLogout}
          />
        ) : (
          <StudentPortal onLogout={handleLogout} onNotify={notify} />
        )
      )}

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
          className={`fixed bottom-5 right-5 z-50 max-w-sm px-4 py-3 rounded-2xl liquid-glass-floating bx-panel-enter text-xs font-medium flex items-center gap-2.5 ${
            toast.type === 'err'
              ? 'border-red-400/45 text-red-100'
              : 'border-white/25 text-white'
          }`}
        >
          <span
            aria-hidden="true"
            className={`w-2 h-2 rounded-full shrink-0 ${
              toast.type === 'err' ? 'bg-red-400' : 'bg-[#F5F5F5]'
            }`}
          />
          <span>{toast.text}</span>
        </div>
      )}
    </>
  );
}
