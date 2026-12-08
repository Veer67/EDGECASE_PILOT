import React, { useState } from 'react';
import {
  Activity,
  Bell,
  Bot,
  Bug,
  ChevronLeft,
  ChevronRight,
  FileBarChart2,
  FolderKanban,
  HelpCircle,
  History,
  LayoutDashboard,
  LogOut,
  Menu,
  Play,
  PlusSquare,
  Plug,
  Search,
  Settings,
  Shield,
  X,
} from 'lucide-react';
import { IntegrationStatusItem, NavSectionId, Project, UserProfile } from '../types';
import { DEMO_BANNER_LABEL } from '../data/demoData';

interface WorkspaceShellProps {
  activeNav: NavSectionId;
  onSelectNav: (nav: NavSectionId) => void;
  projects: Project[];
  selectedProjectId: string;
  onSelectProject: (id: string) => void;
  searchQuery: string;
  onSearchChange: (q: string) => void;
  user: UserProfile | null;
  demoMode: boolean;
  onToggleDemoMode: () => void;
  onSignOut: () => void;
  integrations: IntegrationStatusItem[];
  notifications: Array<{ id: string; title: string; detail: string; time: string }>;
  children: React.ReactNode;
}

const MAIN_NAV: Array<{ id: NavSectionId; label: string; icon: React.ComponentType<{ className?: string }> }> = [
  { id: 'overview', label: 'Overview', icon: LayoutDashboard },
  { id: 'projects', label: 'Projects', icon: FolderKanban },
  { id: 'new-test', label: 'New Test', icon: PlusSquare },
  { id: 'live-sessions', label: 'Live Sessions', icon: Activity },
  { id: 'test-reports', label: 'Test Reports', icon: FileBarChart2 },
  { id: 'bug-explorer', label: 'Bug Explorer', icon: Bug },
  { id: 'test-history', label: 'Test History', icon: History },
];

const SECONDARY_NAV: Array<{ id: NavSectionId; label: string; icon: React.ComponentType<{ className?: string }> }> = [
  { id: 'ai-agent', label: 'AI Agent', icon: Bot },
  { id: 'integrations', label: 'Integrations', icon: Plug },
  { id: 'security-center', label: 'Security Center', icon: Shield },
  { id: 'settings', label: 'Settings', icon: Settings },
];

export const WorkspaceShell: React.FC<WorkspaceShellProps> = ({
  activeNav,
  onSelectNav,
  projects,
  selectedProjectId,
  onSelectProject,
  searchQuery,
  onSearchChange,
  user,
  demoMode,
  onToggleDemoMode,
  onSignOut,
  integrations,
  notifications,
  children,
}) => {
  const [collapsed, setCollapsed] = useState(false);
  const [mobileMenuOpen, setMobileMenuOpen] = useState(false);
  const [showNotifs, setShowNotifs] = useState(false);
  const [showHelp, setShowHelp] = useState(false);

  const playwrightStatus = integrations.find((i) => i.id === 'playwright')?.status || 'not_configured';
  const androidStatus = integrations.find((i) => i.id === 'android_runner')?.status || 'not_configured';
  const geminiStatus = integrations.find((i) => i.id === 'gemini')?.status || 'not_configured';

  const statusText = (s: string) =>
    s === 'connected' ? 'Connected' : s === 'disconnected' ? 'Disconnected' : s === 'error' ? 'Error' : 'Not Configured';

  const renderNavItems = (
    items: typeof MAIN_NAV,
    onItemClick?: () => void
  ) =>
    items.map((item) => {
      const Icon = item.icon;
      const isActive = activeNav === item.id;
      return (
        <button
          key={item.id}
          type="button"
          title={collapsed ? item.label : undefined}
          onClick={() => {
            onSelectNav(item.id);
            onItemClick?.();
          }}
          className={`w-full flex items-center gap-3 px-3 py-2 rounded-lg text-sm font-medium transition-colors whitespace-nowrap ${
            isActive
              ? 'bg-blue-600/15 text-blue-400 border border-blue-500/25'
              : 'text-slate-400 hover:text-slate-100 hover:bg-slate-800/40 border border-transparent'
          } ${collapsed ? 'justify-center px-2' : ''}`}
        >
          <Icon className="w-4 h-4 shrink-0" />
          {!collapsed && <span className="truncate">{item.label}</span>}
        </button>
      );
    });

  return (
    <div className="min-h-screen bg-[#070B14] text-slate-100 flex">
      {/* Desktop Sidebar */}
      <aside
        className={`hidden lg:flex flex-col shrink-0 bg-[#0A0F1D] border-r border-slate-800/80 transition-all duration-150 ${
          collapsed ? 'w-[72px]' : 'w-[256px]'
        }`}
      >
        {/* Brand */}
        <div className="h-14 px-4 flex items-center justify-between border-b border-slate-800/80">
          <div className="flex items-center gap-2.5 min-w-0">
            <div className="w-8 h-8 rounded-lg bg-[#0D1322] border border-slate-700/80 flex items-center justify-center shrink-0">
              <svg viewBox="0 0 24 24" className="w-4 h-4 text-blue-400" fill="none" stroke="currentColor" strokeWidth="2">
                <path d="M12 3l8 4.5v9L12 21l-8-4.5v-9L12 3z" />
                <path d="M12 12l8-4.5M12 12v9M12 12L4 7.5" />
              </svg>
            </div>
            {!collapsed && (
              <span className="font-display text-sm font-semibold tracking-tight text-slate-100 truncate">
                EDGECASE PILOT
              </span>
            )}
          </div>
          <button
            type="button"
            onClick={() => setCollapsed((c) => !c)}
            title={collapsed ? 'Expand sidebar' : 'Collapse sidebar'}
            className="p-1.5 rounded-md text-slate-400 hover:text-slate-100 hover:bg-slate-800/50 transition-colors"
          >
            {collapsed ? <ChevronRight className="w-4 h-4" /> : <ChevronLeft className="w-4 h-4" />}
          </button>
        </div>

        {/* Nav lists */}
        <div className="flex-1 overflow-y-auto px-3 py-4 space-y-6">
          <nav aria-label="Main navigation" className="space-y-1">
            {renderNavItems(MAIN_NAV)}
          </nav>

          <div className="border-t border-slate-800/80 pt-4">
            <nav aria-label="Secondary navigation" className="space-y-1">
              {renderNavItems(SECONDARY_NAV)}
            </nav>
          </div>
        </div>

        {/* Runner & AI Connection Summary */}
        {!collapsed && (
          <div className="px-4 py-3 border-t border-slate-800/80 text-xs space-y-1.5">
            <div className="text-slate-500 font-medium">Execution Engines</div>
            <div className="flex items-center justify-between text-slate-300">
              <span>AI Agent</span>
              <span className={geminiStatus === 'connected' ? 'text-emerald-400' : 'text-amber-400'}>
                {statusText(geminiStatus)}
              </span>
            </div>
            <div className="flex items-center justify-between text-slate-300">
              <span>Web (Playwright)</span>
              <span className={playwrightStatus === 'connected' ? 'text-emerald-400' : 'text-amber-400'}>
                {statusText(playwrightStatus)}
              </span>
            </div>
            <div className="flex items-center justify-between text-slate-300">
              <span>Android Runner</span>
              <span className={androidStatus === 'connected' ? 'text-emerald-400' : 'text-slate-400'}>
                {statusText(androidStatus)}
              </span>
            </div>
          </div>
        )}

        {/* User Profile */}
        <div className="p-3 border-t border-slate-800/80 flex items-center justify-between gap-2">
          <div className="flex items-center gap-2.5 min-w-0">
            <img
              src="/src/assets/images/avatar_qa_engineer_1796617151810.jpg"
              alt={user?.name || 'QA Engineer'}
              referrerPolicy="no-referrer"
              className="w-8 h-8 rounded-lg object-cover border border-slate-700/80 shrink-0"
            />
            {!collapsed && (
              <div className="min-w-0">
                <div className="text-xs font-medium text-slate-100 truncate">
                  {demoMode ? 'Demo Workspace' : user?.name || 'QA Engineer'}
                </div>
                <div className="text-[11px] text-slate-400 truncate">
                  {demoMode ? 'Read-Only Preview' : user?.role || 'engineer'}
                </div>
              </div>
            )}
          </div>
          {!collapsed && (
            <button
              type="button"
              onClick={onSignOut}
              title={demoMode ? 'Exit Demo Mode' : 'Sign Out'}
              className="p-1.5 rounded-md text-slate-400 hover:text-slate-100 hover:bg-slate-800/50 transition-colors shrink-0"
            >
              <LogOut className="w-4 h-4" />
            </button>
          )}
        </div>
      </aside>

      {/* Mobile Drawer */}
      {mobileMenuOpen && (
        <div className="fixed inset-0 z-50 lg:hidden flex">
          <div className="fixed inset-0 bg-black/70" onClick={() => setMobileMenuOpen(false)} />
          <aside className="relative w-72 max-w-[85vw] bg-[#0A0F1D] border-r border-slate-800 flex flex-col h-full">
            <div className="h-14 px-4 flex items-center justify-between border-b border-slate-800">
              <span className="font-display text-sm font-semibold text-slate-100">EDGECASE PILOT</span>
              <button
                type="button"
                onClick={() => setMobileMenuOpen(false)}
                className="p-1.5 text-slate-400 hover:text-slate-100"
              >
                <X className="w-5 h-5" />
              </button>
            </div>
            <div className="flex-1 overflow-y-auto px-3 py-4 space-y-6">
              <nav className="space-y-1">
                {renderNavItems(MAIN_NAV, () => setMobileMenuOpen(false))}
              </nav>
              <div className="border-t border-slate-800 pt-4">
                <nav className="space-y-1">
                  {renderNavItems(SECONDARY_NAV, () => setMobileMenuOpen(false))}
                </nav>
              </div>
            </div>
          </aside>
        </div>
      )}

      {/* Main Column */}
      <div className="flex-1 flex flex-col min-w-0">
        {/* Top Bar */}
        <header className="h-14 px-4 lg:px-6 bg-[#0A0F1D] border-b border-slate-800/80 flex items-center justify-between gap-4 shrink-0">
          <div className="flex items-center gap-3 min-w-0">
            <button
              type="button"
              onClick={() => setMobileMenuOpen(true)}
              className="lg:hidden p-2 -ml-1 text-slate-400 hover:text-slate-100"
              aria-label="Open navigation"
            >
              <Menu className="w-5 h-5" />
            </button>

            <div className="flex items-center gap-2 min-w-0">
              <label htmlFor="global-project-select" className="text-xs text-slate-400 hidden sm:inline whitespace-nowrap">
                Project
              </label>
              <select
                id="global-project-select"
                value={selectedProjectId}
                onChange={(e) => onSelectProject(e.target.value)}
                className="bg-[#0D1322] border border-slate-800 rounded-lg px-2.5 py-1.5 text-xs text-slate-100 focus:outline-none focus:border-blue-500 max-w-[200px] sm:max-w-[240px] truncate"
              >
                <option value="all">All Projects ({projects.length})</option>
                {projects.map((p) => (
                  <option key={p.id} value={p.id}>
                    {p.name}
                  </option>
                ))}
              </select>
            </div>

            <div className="relative hidden md:block w-64 lg:w-72">
              <Search className="w-3.5 h-3.5 text-slate-500 absolute left-3 top-1/2 -translate-y-1/2 pointer-events-none" />
              <input
                type="search"
                value={searchQuery}
                onChange={(e) => onSearchChange(e.target.value)}
                placeholder="Search projects, issues, sessions..."
                className="w-full pl-8 pr-3 py-1.5 text-xs bg-[#0D1322] border border-slate-800 rounded-lg text-slate-100 placeholder:text-slate-500 focus:outline-none focus:border-blue-500"
              />
            </div>
          </div>

          <div className="flex items-center gap-2 shrink-0">
            <button
              type="button"
              onClick={onToggleDemoMode}
              className={`px-3 py-1.5 rounded-lg text-xs font-medium border transition-colors whitespace-nowrap ${
                demoMode
                  ? 'bg-amber-500/15 border-amber-500/40 text-amber-300 hover:bg-amber-500/25'
                  : 'bg-[#0D1322] border-slate-800 text-slate-300 hover:text-slate-100 hover:border-slate-700'
              }`}
            >
              {demoMode ? 'Exit Demo Mode' : 'Demo Mode'}
            </button>

            <button
              type="button"
              onClick={() => onSelectNav('new-test')}
              className="hidden sm:flex items-center gap-1.5 px-3 py-1.5 bg-blue-600 hover:bg-blue-500 text-white text-xs font-medium rounded-lg transition-colors whitespace-nowrap"
            >
              <Play className="w-3.5 h-3.5" />
              <span>New Test</span>
            </button>

            <div className="relative">
              <button
                type="button"
                onClick={() => {
                  setShowNotifs((v) => !v);
                  setShowHelp(false);
                }}
                aria-label="Notifications"
                className="p-2 rounded-lg text-slate-400 hover:text-slate-100 hover:bg-slate-800/50 transition-colors relative"
              >
                <Bell className="w-4 h-4" />
                {notifications.length > 0 && (
                  <span className="absolute top-1.5 right-1.5 w-1.5 h-1.5 rounded-full bg-blue-400" />
                )}
              </button>
              {showNotifs && (
                <div className="absolute right-0 mt-2 w-80 bg-[#0D1322] border border-slate-800 rounded-xl p-3 shadow-xl z-40">
                  <div className="flex items-center justify-between mb-2 pb-2 border-b border-slate-800/80">
                    <span className="text-xs font-semibold text-slate-200">Recent Events</span>
                    <button
                      type="button"
                      onClick={() => setShowNotifs(false)}
                      className="text-xs text-slate-400 hover:text-slate-200"
                    >
                      Close
                    </button>
                  </div>
                  {notifications.length === 0 ? (
                    <div className="py-4 text-center text-xs text-slate-500">No recent notifications.</div>
                  ) : (
                    <div className="space-y-2 max-h-64 overflow-y-auto">
                      {notifications.map((n) => (
                        <div key={n.id} className="text-xs p-2 rounded-lg bg-[#070B14] border border-slate-800/60">
                          <div className="font-medium text-slate-200">{n.title}</div>
                          <div className="text-slate-400 mt-0.5">{n.detail}</div>
                          <div className="text-[11px] text-slate-500 font-mono mt-1">{n.time}</div>
                        </div>
                      ))}
                    </div>
                  )}
                </div>
              )}
            </div>

            <button
              type="button"
              onClick={() => {
                setShowHelp((v) => !v);
                setShowNotifs(false);
              }}
              aria-label="Help"
              className="p-2 rounded-lg text-slate-400 hover:text-slate-100 hover:bg-slate-800/50 transition-colors"
            >
              <HelpCircle className="w-4 h-4" />
            </button>

            <button
              type="button"
              onClick={() => onSelectNav('settings')}
              aria-label="Workspace settings"
              className="p-2 rounded-lg text-slate-400 hover:text-slate-100 hover:bg-slate-800/50 transition-colors"
            >
              <Settings className="w-4 h-4" />
            </button>
          </div>
        </header>

        {/* Demo Mode Isolation Banner */}
        {demoMode && (
          <div className="bg-amber-950/40 border-b border-amber-700/40 px-4 lg:px-6 py-2 flex flex-wrap items-center justify-between gap-2 text-xs text-amber-200">
            <div className="font-medium tracking-wide">
              {DEMO_BANNER_LABEL} — Sample projects, screenshots, and reports are isolated from real execution records.
            </div>
            <button
              type="button"
              onClick={onToggleDemoMode}
              className="text-amber-300 underline hover:text-amber-100 whitespace-nowrap"
            >
              Switch to Live Workspace
            </button>
          </div>
        )}

        {/* Help Drawer */}
        {showHelp && (
          <div className="bg-[#0D1322] border-b border-slate-800 px-4 lg:px-6 py-4 text-xs text-slate-300">
            <div className="max-w-5xl flex flex-col sm:flex-row sm:items-center justify-between gap-4">
              <div className="space-y-1">
                <div className="font-semibold text-slate-100">EDGECASE PILOT Workflow</div>
                <p className="text-slate-400">
                  1. Create a project → 2. Launch a Web Test (Playwright + Gemini) or stage an Android APK → 3. Monitor Live Sessions via SSE → 4. Triage findings in Bug Explorer → 5. Export HTML/JSON reports.
                </p>
              </div>
              <button
                type="button"
                onClick={() => setShowHelp(false)}
                className="px-3 py-1.5 bg-[#070B14] border border-slate-800 rounded-lg text-slate-300 hover:text-slate-100 shrink-0 self-start"
              >
                Dismiss
              </button>
            </div>
          </div>
        )}

        {/* Main Viewport */}
        <main className="flex-1 overflow-y-auto p-4 lg:p-6">
          <div className="max-w-[1380px] mx-auto">{children}</div>
        </main>
      </div>
    </div>
  );
};
