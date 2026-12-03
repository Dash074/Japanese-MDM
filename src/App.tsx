import { useEffect, useState } from "react";
import { Link, NavLink, Route, Routes, useLocation, useSearchParams } from "react-router-dom";
import { Home } from "./features/home/Home";
import { KanjiDetail } from "./features/library/KanjiDetail";
import { Library } from "./features/library/Library";
import { Drill } from "./features/drill/Drill";
import { Practice } from "./features/practice/Practice";
import { ProgressPage } from "./features/progress/ProgressPage";
import { Quiz } from "./features/quiz/Quiz";
import { Review } from "./features/review/Review";
import { Settings } from "./features/settings/Settings";
import { useKanjiData } from "./lib/data";
import { useProgress } from "./lib/progress";
import { startSync } from "./lib/sync";
import { ErrorBoundary } from "./ui/ErrorBoundary";

const NAV = [
  { to: "/", jp: "今日", en: "Today" },
  { to: "/review", jp: "復習", en: "Review" },
  { to: "/library", jp: "漢字帳", en: "Kanji" },
  { to: "/progress", jp: "成績", en: "Progress" },
];

type Theme = "system" | "light" | "dark";
const THEMES: Theme[] = ["system", "light", "dark"];

function useTheme(): [Theme, () => void] {
  const [theme, setTheme] = useState<Theme>(() => {
    try {
      return (localStorage.getItem("fude-theme") as Theme) || "system";
    } catch {
      return "system";
    }
  });
  useEffect(() => {
    const root = document.documentElement;
    if (theme === "system") root.removeAttribute("data-theme");
    else root.setAttribute("data-theme", theme);
    try {
      localStorage.setItem("fude-theme", theme);
    } catch {
      /* storage unavailable */
    }
  }, [theme]);
  return [theme, () => setTheme(THEMES[(THEMES.indexOf(theme) + 1) % THEMES.length])];
}

export function App() {
  const { data, error, retry } = useKanjiData();
  const location = useLocation();
  const [theme, cycleTheme] = useTheme();
  useEffect(startSync, []);
  useStudyEnrolment();
  return (
    <div className="min-h-screen">
      <header className="border-b border-grid">
        <div className="mx-auto flex max-w-5xl items-center justify-between gap-2 px-3 py-3 sm:gap-4 sm:px-4">
          <NavLink to="/" className="flex items-center gap-2">
            <span className="grid h-9 w-9 place-items-center rounded-sm bg-shu font-mincho text-xl font-bold text-on-shu">筆</span>
            <span className="hidden font-mincho text-lg font-bold tracking-wide sm:inline">Fude</span>
          </NavLink>
          <nav className="flex items-stretch gap-0.5 sm:gap-1">
            {NAV.map((n) => (
              <NavLink
                key={n.to}
                to={n.to}
                end={n.to === "/"}
                className={({ isActive }) =>
                  `flex flex-col items-center whitespace-nowrap rounded-b-sm border-t-[3px] px-1.5 pb-1 pt-1.5 text-center transition sm:px-3 ${
                    isActive ? "border-shu bg-surface text-ink" : "border-transparent text-ink-muted hover:text-ink"
                  }`
                }
              >
                <span className="font-mincho text-sm font-bold leading-tight">{n.jp}</span>
                <span className="text-[10px] uppercase tracking-wide max-[359px]:hidden sm:tracking-widest">{n.en}</span>
              </NavLink>
            ))}
            <button
              onClick={cycleTheme}
              className="grid min-w-7 place-items-center px-1 sm:min-w-8 font-mincho text-sm text-ink-muted hover:text-ink"
              title={`Theme: ${theme}`}
              aria-label={`Theme: ${theme}`}
            >
              {theme === "dark" ? "夜" : theme === "light" ? "昼" : "自"}
            </button>
            <NavLink
              to="/settings"
              title="Settings"
              aria-label="Settings"
              className={({ isActive }) =>
                `grid min-w-7 place-items-center px-1 sm:min-w-8 transition ${isActive ? "text-shu" : "text-ink-muted hover:text-ink"}`
              }
            >
              <GearIcon />
            </NavLink>
          </nav>
        </div>
      </header>
      <main className="mx-auto max-w-5xl px-4 py-6 sm:py-10">
        {error && !data ? (
          <section role="alert" className="mx-auto max-w-md space-y-3 py-20 text-center">
            <p className="font-mincho text-xl">漢字データを読み込めませんでした</p>
            <p className="text-ink-muted">Couldn't load the kanji data. Check your connection and try again.</p>
            <button onClick={retry} className="text-ai hover:underline">↻ Retry</button>
          </section>
        ) : !data ? (
          <p className="py-20 text-center font-mincho text-ink-muted">
            墨を磨っています… <span className="text-sm">(loading)</span>
          </p>
        ) : (
          <ErrorBoundary resetKey={location.pathname + location.search}>
          <Routes>
            <Route path="/" element={<Home data={data} />} />
            <Route path="/library" element={<Library data={data} />} />
            <Route path="/kanji/:char" element={<KanjiDetail data={data} />} />
            <Route path="/practice" element={<Practice data={data} />} />
            <Route path="/practice/:char" element={<Practice data={data} />} />
            <Route path="/review" element={<Review data={data} />} />
            <Route path="/drill" element={<Drill data={data} />} />
            <Route path="/progress" element={<ProgressPage data={data} />} />
            <Route path="/quiz" element={<Quiz data={data} />} />
            <Route path="/settings" element={<Settings />} />
            <Route
              path="*"
              element={
                <section className="py-20 text-center">
                  <p className="font-mincho text-xl">迷子 — page not found</p>
                  <Link to="/" className="mt-3 inline-block text-ai hover:underline">Back to Today</Link>
                </section>
              }
            />
          </Routes>
          </ErrorBoundary>
        )}
      </main>
      <footer className="mx-auto max-w-5xl px-4 pb-8 pt-4 text-xs text-ink-muted">
        Stroke data: KanjiVG © Ulrich Apel (CC BY-SA 3.0) · Dictionary: KANJIDIC2 © EDRDG (CC BY-SA 4.0)
      </footer>
    </div>
  );
}

function GearIcon() {
  return (
    <svg viewBox="0 0 24 24" className="h-5 w-5" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" aria-hidden>
      <circle cx="12" cy="12" r="3" />
      <path d="M19.4 15a1.65 1.65 0 0 0 .33 1.82l.06.06a2 2 0 1 1-2.83 2.83l-.06-.06a1.65 1.65 0 0 0-1.82-.33 1.65 1.65 0 0 0-1 1.51V21a2 2 0 1 1-4 0v-.09A1.65 1.65 0 0 0 9 19.4a1.65 1.65 0 0 0-1.82.33l-.06.06a2 2 0 1 1-2.83-2.83l.06-.06a1.65 1.65 0 0 0 .33-1.82 1.65 1.65 0 0 0-1.51-1H3a2 2 0 1 1 0-4h.09A1.65 1.65 0 0 0 4.6 9a1.65 1.65 0 0 0-.33-1.82l-.06-.06a2 2 0 1 1 2.83-2.83l.06.06a1.65 1.65 0 0 0 1.82.33H9a1.65 1.65 0 0 0 1-1.51V3a2 2 0 1 1 4 0v.09a1.65 1.65 0 0 0 1 1.51 1.65 1.65 0 0 0 1.82-.33l.06-.06a2 2 0 1 1 2.83 2.83l-.06.06a1.65 1.65 0 0 0-.33 1.82V9a1.65 1.65 0 0 0 1.51 1H21a2 2 0 1 1 0 4h-.09a1.65 1.65 0 0 0-1.51 1z" />
    </svg>
  );
}

/** Enrol this browser in a study group via a link: /?study=control or /?study=full (implementation.md §7.5). */
function useStudyEnrolment() {
  const [params, setParams] = useSearchParams();
  const setSettings = useProgress((s) => s.setSettings);
  useEffect(() => {
    const g = params.get("study");
    if (g === "control" || g === "full") {
      setSettings({ study: g });
      params.delete("study");
      setParams(params, { replace: true });
    }
  }, [params, setParams, setSettings]);
}
