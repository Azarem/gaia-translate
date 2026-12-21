import { lazy, Suspense } from 'react';
import { Route, Routes } from 'react-router';
import { NotFound, Shell } from '@/ui/Shell.tsx';
import { Spinner } from '@/ui/primitives.tsx';

const Home = lazy(() => import('./pages/Home.tsx'));
const GamePage = lazy(() => import('./pages/GamePage.tsx'));
const NewLanguage = lazy(() => import('./pages/NewLanguage.tsx'));
const AuthCallback = lazy(() => import('./auth/AuthCallback.tsx'));
const Browser = lazy(() => import('./browser/Browser.tsx'));
const SettingsPage = lazy(() => import('./pages/settings/SettingsPage.tsx'));
const ProgressPage = lazy(() => import('./pages/ProgressPage.tsx'));
const LanguageDetails = lazy(() => import('./pages/LanguageDetails.tsx'));
const Account = lazy(() => import('./pages/Account.tsx'));
const Profile = lazy(() => import('./pages/Profile.tsx'));
const Notifications = lazy(() => import('./pages/Notifications.tsx'));
const Leaderboard = lazy(() => import('./pages/Leaderboard.tsx'));
const Admin = lazy(() => import('./pages/Admin.tsx'));
const About = lazy(() => import('./pages/Static.tsx').then((m) => ({ default: m.About })));
const Privacy = lazy(() => import('./pages/Static.tsx').then((m) => ({ default: m.Privacy })));
const Terms = lazy(() => import('./pages/Static.tsx').then((m) => ({ default: m.Terms })));

function Loading() {
  return (
    <div className="flex flex-1 justify-center py-24">
      <Spinner className="size-8" />
    </div>
  );
}

export function App() {
  return (
    <Suspense fallback={<Loading />}>
      <Routes>
        <Route element={<Shell />}>
          <Route index element={<Home />} />
          <Route path="auth/callback" element={<AuthCallback />} />
          <Route path="g/:game" element={<Browser />} />
          <Route path="g/:game/s/:key" element={<Browser />} />
          <Route path="g/:game/languages" element={<GamePage />} />
          <Route path="g/:game/new" element={<NewLanguage />} />
          <Route path="g/:game/:code/settings/:tab?" element={<SettingsPage />} />
          <Route path="g/:game/:code/progress" element={<ProgressPage />} />
          <Route path="g/:game/:code/about" element={<LanguageDetails />} />
          <Route path="g/:game/:code" element={<Browser />} />
          <Route path="g/:game/:code/s/:key" element={<Browser />} />
          <Route path="me" element={<Account />} />
          <Route path="u/:handle" element={<Profile />} />
          <Route path="notifications" element={<Notifications />} />
          <Route path="leaderboard" element={<Leaderboard />} />
          <Route path="admin" element={<Admin />} />
          <Route path="about" element={<About />} />
          <Route path="privacy" element={<Privacy />} />
          <Route path="terms" element={<Terms />} />
          <Route path="*" element={<NotFound />} />
        </Route>
      </Routes>
    </Suspense>
  );
}
