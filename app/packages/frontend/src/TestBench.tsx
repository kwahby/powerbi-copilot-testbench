import { useCallback, useEffect, useRef, useState, type ReactNode } from 'react';
import {
  BookOpen,
  ChevronLeft,
  GitCompareArrows,
  LayoutDashboard,
  LayoutGrid,
  Moon,
  Radio,
  RefreshCw,
  Settings,
  SlidersHorizontal,
  Sun,
  type LucideIcon,
} from 'lucide-react';
import { clsx } from 'clsx';

import { BrandMark } from '@/components/bench-ui';
import { EmptyState, ErrorState, LoadingState } from '@/components/states';
import { useTheme } from '@/hooks/theme.context';
import { loadLiveState, loadProjectData, loadProjects, type ProjectData } from '@/lib/bench-data';
import { liveSignature, runnerState, type RunnerState } from '@/lib/live';
import { formatHash, HOME, parseHash, type PageId, type Route } from '@/lib/routes';
import { isActiveRequest } from '@/lib/runs';
import { buttonClass } from '@/lib/ui';
import type { ProjectRecord, RunnerHeartbeatRecord } from '@rayfin-app/shared';
import { ComparePage } from './pages/Compare';
import { OverviewPage } from './pages/Overview';
import { PrepLogPage } from './pages/PrepLog';
import { ProjectsHome } from './pages/ProjectsHome';
import { RunsPage } from './pages/Runs';
import { SettingsPage } from './pages/Settings';
import { RunnerPill } from './pages/shared';
import { TestCasesPage } from './pages/TestCases';

const navigation: Array<{ id: PageId; label: string; icon: LucideIcon }> = [
  { id: 'overview', label: 'Overview', icon: LayoutDashboard },
  { id: 'cases', label: 'Test cases', icon: BookOpen },
  { id: 'runs', label: 'Runs', icon: Radio },
  { id: 'compare', label: 'Compare', icon: GitCompareArrows },
  { id: 'prep', label: 'Prep log', icon: SlidersHorizontal },
  { id: 'settings', label: 'Settings', icon: Settings },
];

const FAST_POLL_MS = 8_000;
const SLOW_POLL_MS = 60_000;
const LOAD_ERROR = 'Fabric data could not be loaded. Check your sign-in and app permissions, then retry.';
const MISSING_PROJECT = 'This project no longer exists.';
const CHECKING_RUNNER: RunnerState = { kind: 'asleep', label: 'Checking runner…', hint: 'Reading the runner status.' };

interface DataError {
  projectId: string;
  missing: boolean;
}

function scrollToTop() {
  if (typeof window.scrollTo === 'function') window.scrollTo({ top: 0, behavior: 'smooth' });
}

function currentRoute(): Route {
  return typeof window === 'undefined' ? HOME : parseHash(window.location.hash);
}

export function TestBench() {
  const [route, setRoute] = useState<Route>(currentRoute);
  const [projects, setProjects] = useState<ProjectRecord[] | null>(null);
  const [projectsError, setProjectsError] = useState(false);
  const [data, setData] = useState<ProjectData | null>(null);
  const [dataError, setDataError] = useState<DataError | null>(null);
  const [runner, setRunner] = useState<RunnerHeartbeatRecord | null>(null);
  const [checkedAt, setCheckedAt] = useState(0);
  const [homeActive, setHomeActive] = useState(false);
  const [homeVersion, setHomeVersion] = useState(0);
  const [refreshing, setRefreshing] = useState(false);
  const [focusCaseKey, setFocusCaseKey] = useState<string | null>(null);
  const { isDark, toggleTheme } = useTheme();

  const projectId = route.projectId;
  const currentProject = useRef<string | null>(projectId);
  const signature = useRef<string | null>(null);
  const homeSignature = useRef<string | null>(null);

  useEffect(() => {
    currentProject.current = projectId;
  }, [projectId]);

  useEffect(() => {
    const onHashChange = () => setRoute(parseHash(window.location.hash));
    window.addEventListener('hashchange', onHashChange);
    return () => window.removeEventListener('hashchange', onHashChange);
  }, []);

  const go = useCallback((next: Route) => {
    const hash = formatHash(next);
    if (window.location.hash !== hash) window.location.hash = hash;
    setRoute(next);
  }, []);

  const reloadProjects = useCallback(async () => {
    try {
      const list = await loadProjects();
      setProjects(list);
      setProjectsError(false);
    } catch {
      setProjectsError(true);
    }
  }, []);

  useEffect(() => {
    let active = true;
    void (async () => {
      try {
        const list = await loadProjects();
        if (!active) return;
        setProjects(list);
        setProjectsError(false);
      } catch {
        if (active) setProjectsError(true);
      }
    })();
    return () => {
      active = false;
    };
  }, []);

  const refreshProject = useCallback(async () => {
    if (!projectId) return;
    try {
      const loaded = await loadProjectData(projectId);
      if (currentProject.current !== projectId) return;
      signature.current = liveSignature(loaded);
      setData(loaded);
      setDataError(null);
    } catch (error) {
      if (currentProject.current !== projectId) return;
      setDataError({ projectId, missing: error instanceof Error && error.message === MISSING_PROJECT });
    }
  }, [projectId]);

  useEffect(() => {
    if (!projectId) return;
    let active = true;
    void (async () => {
      try {
        const loaded = await loadProjectData(projectId);
        if (!active) return;
        signature.current = liveSignature(loaded);
        setData(loaded);
        setDataError(null);
      } catch (error) {
        if (!active) return;
        setDataError({ projectId, missing: error instanceof Error && error.message === MISSING_PROJECT });
      }
    })();
    return () => {
      active = false;
    };
  }, [projectId]);

  const projectData = data && data.project.id === projectId ? data : null;
  const activeWork = projectId
    ? Boolean(projectData && (projectData.requests.some(isActiveRequest) || projectData.runs.some((run) => run.status === 'running')))
    : homeActive;

  // Background polling: fast while work is queued or running, slow otherwise, paused while the tab is hidden.
  useEffect(() => {
    let active = true;
    let busy = false;
    let timer: number | undefined;
    const delay = activeWork ? FAST_POLL_MS : SLOW_POLL_MS;

    const tick = async () => {
      if (busy || document.hidden) return;
      busy = true;
      try {
        const live = await loadLiveState(projectId);
        if (!active) return;
        setRunner(live.runner);
        setCheckedAt(Date.now());
        if (projectId) {
          if (signature.current !== null && liveSignature(live) !== signature.current) await refreshProject();
        } else {
          const next = liveSignature({ runs: [], requests: live.requests });
          setHomeActive(live.requests.some(isActiveRequest));
          if (homeSignature.current !== null && next !== homeSignature.current) {
            await reloadProjects();
            setHomeVersion((value) => value + 1);
          }
          homeSignature.current = next;
        }
      } catch {
        // Polling is best effort; the next tick tries again.
      } finally {
        busy = false;
      }
      if (active) {
        window.clearTimeout(timer);
        timer = window.setTimeout(() => void tick(), delay);
      }
    };
    const onVisible = () => {
      if (!document.hidden) {
        window.clearTimeout(timer);
        void tick();
      }
    };

    timer = window.setTimeout(() => void tick(), 0);
    document.addEventListener('visibilitychange', onVisible);
    return () => {
      active = false;
      window.clearTimeout(timer);
      document.removeEventListener('visibilitychange', onVisible);
    };
  }, [projectId, activeWork, refreshProject, reloadProjects]);

  const refreshAll = useCallback(async () => {
    setRefreshing(true);
    try {
      const [live] = await Promise.all([
        loadLiveState(projectId).catch(() => null),
        projectId ? refreshProject() : reloadProjects(),
      ]);
      if (live) {
        setRunner(live.runner);
        setCheckedAt(Date.now());
      }
      if (!projectId) setHomeVersion((value) => value + 1);
    } finally {
      setRefreshing(false);
    }
  }, [projectId, refreshProject, reloadProjects]);

  const runnerInfo = checkedAt ? runnerState(runner, checkedAt) : CHECKING_RUNNER;

  function navigate(page: PageId) {
    if (!projectId) return;
    setFocusCaseKey(null);
    go({ projectId, page, runId: null });
    scrollToTop();
  }

  function openRun(runId: string, caseKey?: string) {
    if (!projectId) return;
    setFocusCaseKey(caseKey ?? null);
    go({ projectId, page: 'runs', runId });
    if (!caseKey) scrollToTop();
  }

  function openProject(id: string) {
    setFocusCaseKey(null);
    go({ projectId: id, page: 'overview', runId: null });
    scrollToTop();
    void reloadProjects();
  }

  function goHome() {
    setFocusCaseKey(null);
    go(HOME);
    scrollToTop();
  }

  if (projects === null) {
    return (
      <div className="dark relative isolate grid min-h-screen place-items-center overflow-hidden bg-hero p-600 text-hero-foreground">
        <div aria-hidden="true" className="pointer-events-none absolute inset-0 -z-10 bg-hero-glow" />
        <div aria-hidden="true" className="pointer-events-none absolute inset-0 -z-10 bg-dot-grid opacity-40" />
        <main className="w-full max-w-2xl space-y-600">
          <div className="flex items-center gap-400">
            <BrandMark />
            <div>
              <p className="text-200 leading-200 font-semibold uppercase tracking-widest text-hero-muted">Power BI Copilot</p>
              <h1 className="font-heading text-hero-800 leading-hero-800 font-bold tracking-tight">Copilot Test Bench</h1>
            </div>
          </div>
          {projectsError ? (
            <ErrorState
              message={LOAD_ERROR}
              onRetry={() => {
                setProjectsError(false);
                void reloadProjects();
              }}
            />
          ) : (
            <div className="rounded-3xl bg-card p-500 text-card-foreground shadow-16">
              <LoadingState rows={4} />
            </div>
          )}
        </main>
      </div>
    );
  }

  const project = projectData?.project ?? projects.find((item) => item.id === projectId) ?? null;
  const showError = projectId !== null && !projectData && dataError?.projectId === projectId ? dataError : null;

  const pageContent = (loaded: ProjectData) => {
    switch (route.page) {
      case 'overview':
        return <OverviewPage data={loaded} onNavigate={navigate} onOpenRun={openRun} onRefresh={refreshProject} />;
      case 'cases':
        return <TestCasesPage data={loaded} runner={runnerInfo} onRefresh={refreshProject} onOpenRun={openRun} />;
      case 'runs':
        return (
          <RunsPage
            data={loaded}
            runner={runnerInfo}
            onRefresh={refreshProject}
            selectedRunId={route.runId}
            focusCaseKey={focusCaseKey}
            onSelectRun={(runId) => openRun(runId)}
          />
        );
      case 'compare':
        return <ComparePage data={loaded} onNavigate={navigate} onOpenRun={openRun} />;
      case 'prep':
        return <PrepLogPage data={loaded} onRefresh={refreshProject} onOpenRun={openRun} />;
      case 'settings':
        return (
          <SettingsPage
            data={loaded}
            runner={runnerInfo}
            onRefresh={refreshProject}
            onDeleted={() => {
              goHome();
              void reloadProjects();
            }}
          />
        );
    }
  };

  const counts: Partial<Record<PageId, number>> = projectData
    ? { cases: projectData.cases.length, runs: projectData.runs.length, prep: projectData.changes.length }
    : {};
  const switcherProjects = project && !projects.some((item) => item.id === project.id) ? [project, ...projects] : projects;

  return (
    <div className="min-h-screen bg-background text-foreground lg:flex">
      <aside
        className={clsx(
          'dark relative isolate z-10 flex flex-wrap items-center gap-300 overflow-hidden bg-hero p-400 text-hero-foreground shadow-8',
          'lg:sticky lg:top-0 lg:h-screen lg:w-rail lg:shrink-0 lg:flex-col lg:flex-nowrap lg:items-stretch lg:gap-0 lg:p-0',
        )}
      >
        <div aria-hidden="true" className="pointer-events-none absolute inset-0 -z-10 bg-hero-glow" />
        <div aria-hidden="true" className="pointer-events-none absolute inset-0 -z-10 bg-dot-grid opacity-40" />
        <div aria-hidden="true" className="pointer-events-none absolute inset-0 -z-10 bg-scanlines" />

        <div className="flex min-w-0 flex-1 items-center gap-300 lg:flex-none lg:items-start lg:px-600 lg:pt-800">
          <BrandMark />
          <div className="min-w-0">
            <p className="text-200 leading-200 font-semibold uppercase tracking-widest text-hero-muted">Power BI Copilot</p>
            <h1 className="font-heading text-500 leading-500 font-bold tracking-tight">Copilot Test Bench</h1>
          </div>
        </div>
        <div className="min-w-0 lg:px-600 lg:pt-400">
          <RunnerPill state={runnerInfo} />
        </div>

        <div className="order-2 flex items-center gap-200 lg:order-2 lg:flex-col lg:items-stretch lg:gap-400 lg:border-t lg:border-hero-line lg:p-600">
          {project ? (
            <div className="hidden space-y-200 lg:block">
              <p className="text-200 leading-200 font-semibold uppercase tracking-widest text-hero-muted">Models under test</p>
              <p className="flex items-start gap-200 text-200 leading-300">
                <span aria-hidden="true" className="mt-100 size-200 shrink-0 rounded-full bg-baseline" />
                <span className="min-w-0">
                  <span className="font-semibold">{project.baselineLabel}</span>{' '}
                  <span className="break-words text-hero-muted">· {project.baselineModelName}</span>
                </span>
              </p>
              <p className="flex items-start gap-200 text-200 leading-300">
                <span aria-hidden="true" className="mt-100 size-200 shrink-0 rounded-full bg-hero-accent" />
                <span className="min-w-0">
                  <span className="font-semibold">{project.candidateLabel}</span>{' '}
                  <span className="break-words text-hero-muted">· {project.candidateModelName}</span>
                </span>
              </p>
            </div>
          ) : null}
          <div className="flex items-center gap-200">
            <button
              type="button"
              onClick={() => void refreshAll()}
              disabled={refreshing}
              className={clsx(buttonClass('heroGhost', 'sm'), 'lg:flex-1')}
            >
              <RefreshCw className={clsx('icon-size-100', refreshing && 'animate-spin')} aria-hidden="true" />
              <span className="sr-only sm:not-sr-only">{refreshing ? 'Refreshing…' : 'Refresh'}</span>
            </button>
            <button
              type="button"
              aria-label={isDark ? 'Switch to light theme' : 'Switch to dark theme'}
              onClick={toggleTheme}
              className={buttonClass('heroGhost', 'sm')}
            >
              {isDark ? <Sun className="icon-size-100" aria-hidden="true" /> : <Moon className="icon-size-100" aria-hidden="true" />}
            </button>
          </div>
        </div>

        <nav
          aria-label="Test bench sections"
          className="order-3 -mx-100 w-full lg:order-1 lg:mx-0 lg:mt-600 lg:min-h-0 lg:flex-1 lg:overflow-y-auto lg:px-400"
        >
          {projectId ? (
            <div className="mb-300 flex flex-wrap items-center gap-200 px-100 lg:block lg:space-y-200 lg:px-0">
              <button
                type="button"
                onClick={goHome}
                className="inline-flex items-center gap-100 rounded-lg px-200 py-100 text-200 leading-200 font-semibold text-hero-muted transition-colors hover:text-hero-foreground focus-visible:ring-2 focus-visible:ring-hero-accent focus-visible:outline-none"
              >
                <ChevronLeft className="icon-size-100" aria-hidden="true" /> All projects
              </button>
              <label className="block min-w-0 flex-1 lg:px-200">
                <span className="sr-only">Project</span>
                <select
                  value={projectId}
                  onChange={(event) => {
                    setFocusCaseKey(null);
                    go({ projectId: event.target.value, page: route.page, runId: null });
                  }}
                  className="w-full truncate rounded-xl border border-hero-line bg-hero-foreground/5 px-300 py-200 text-300 leading-300 font-semibold text-hero-foreground focus-visible:ring-2 focus-visible:ring-hero-accent focus-visible:outline-none"
                >
                  {project ? null : <option value={projectId}>Loading…</option>}
                  {switcherProjects.map((item) => (
                    <option key={item.id} value={item.id} className="bg-hero text-hero-foreground">
                      {item.name}
                    </option>
                  ))}
                </select>
              </label>
            </div>
          ) : null}
          <ul className="flex gap-100 overflow-x-auto pb-100 lg:flex-col lg:overflow-visible lg:pb-0">
            {projectId ? (
              navigation.map(({ id, label, icon: Icon }) => {
                const active = route.page === id;
                const count = counts[id];
                return (
                  <li key={id} className="shrink-0">
                    <NavButton active={active} icon={Icon} label={label} onClick={() => navigate(id)}>
                      {id === 'runs' && activeWork ? (
                        <span aria-hidden="true" className="size-200 animate-blink rounded-full bg-live" />
                      ) : count ? (
                        <span className="hidden rounded-full bg-hero-foreground/10 px-200 font-numeric text-200 leading-200 tabular-nums text-hero-muted lg:inline">
                          {count}
                        </span>
                      ) : null}
                    </NavButton>
                  </li>
                );
              })
            ) : (
              <>
                <li className="shrink-0">
                  <NavButton active icon={LayoutGrid} label="All projects" onClick={goHome}>
                    {projects.length ? (
                      <span className="hidden rounded-full bg-hero-foreground/10 px-200 font-numeric text-200 leading-200 tabular-nums text-hero-muted lg:inline">
                        {projects.length}
                      </span>
                    ) : null}
                  </NavButton>
                </li>
                {projects.length ? (
                  <li className="mt-400 hidden px-300 text-200 leading-200 font-semibold uppercase tracking-widest text-hero-muted lg:block" aria-hidden="true">
                    Projects
                  </li>
                ) : null}
                {projects.slice(0, 12).map((item) => (
                  <li key={item.id} className="hidden shrink-0 lg:block">
                    <NavButton active={false} label={item.name} onClick={() => openProject(item.id)} />
                  </li>
                ))}
              </>
            )}
          </ul>
        </nav>
      </aside>

      <main className="min-w-0 flex-1">
        <div className="mx-auto max-w-7xl p-400 md:p-800">
          {!projectId ? (
            <div className="animate-rise">
              {projectsError ? (
                <div className="mb-400">
                  <ErrorState message={LOAD_ERROR} onRetry={() => void reloadProjects()} />
                </div>
              ) : null}
              <ProjectsHome projects={projects} runner={runnerInfo} version={homeVersion} onOpen={openProject} />
            </div>
          ) : projectData ? (
            <div key={`${projectId}:${route.page}`} className="animate-rise">
              {pageContent(projectData)}
            </div>
          ) : showError?.missing ? (
            <EmptyState
              title="This project no longer exists"
              hint="It may have been deleted. Pick another project or create a new one."
              action={
                <button type="button" onClick={goHome} className={buttonClass('primary')}>
                  All projects
                </button>
              }
            />
          ) : showError ? (
            <ErrorState message={LOAD_ERROR} onRetry={() => void refreshProject()} />
          ) : (
            <div className="space-y-400" role="status" aria-label="Loading the project">
              <LoadingState rows={5} />
            </div>
          )}
        </div>
      </main>
    </div>
  );
}

function NavButton({
  active,
  icon: Icon,
  label,
  onClick,
  children,
}: {
  active: boolean;
  icon?: LucideIcon;
  label: string;
  onClick(): void;
  children?: ReactNode;
}) {
  return (
    <button
      type="button"
      aria-current={active ? 'page' : undefined}
      onClick={onClick}
      title={label}
      className={clsx(
        'relative flex w-full items-center gap-300 rounded-xl px-300 py-200 text-left text-300 leading-300 font-semibold transition-colors',
        'focus-visible:ring-2 focus-visible:ring-hero-accent focus-visible:outline-none',
        active ? 'bg-hero-foreground/10 text-hero-foreground' : 'text-hero-muted hover:bg-hero-foreground/5 hover:text-hero-foreground',
      )}
    >
      {active ? <span aria-hidden="true" className="absolute inset-y-200 left-0 w-100 rounded-full bg-hero-accent shadow-glow" /> : null}
      {Icon ? <Icon className={clsx('icon-size-200 shrink-0', active && 'text-hero-accent')} aria-hidden="true" /> : null}
      <span className={clsx('flex-1', Icon ? 'whitespace-nowrap' : 'truncate')}>{label}</span>
      {children}
    </button>
  );
}
