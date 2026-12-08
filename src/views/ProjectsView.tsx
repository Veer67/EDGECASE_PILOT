import React, { useState } from 'react';
import { Archive, ArchiveRestore, Edit3, FolderPlus, Play, Trash2, X } from 'lucide-react';
import { NavSectionId, PlatformType, Project, TestSession } from '../types';

interface ProjectsViewProps {
  projects: Project[];
  sessions: TestSession[];
  demoMode: boolean;
  searchQuery: string;
  onCreateProject: (payload: {
    name: string;
    description: string;
    platform_type: PlatformType;
    target_url: string;
    package_name: string;
    default_config: Record<string, unknown>;
  }) => Promise<void>;
  onUpdateProject: (id: string, payload: Record<string, unknown>) => Promise<void>;
  onDeleteProject: (id: string) => Promise<void>;
  onLaunchTest: (projectId: string) => void;
  onNavigate: (nav: NavSectionId) => void;
}

const DEFAULT_SCOPES = [
  'Basic functionality',
  'UI interaction',
  'Navigation',
  'Form validation',
  'Responsive layout',
  'Error detection',
  'Edge-case exploration',
];

export const ProjectsView: React.FC<ProjectsViewProps> = ({
  projects,
  sessions,
  demoMode,
  searchQuery,
  onCreateProject,
  onUpdateProject,
  onDeleteProject,
  onLaunchTest,
}) => {
  const [filterMode, setFilterMode] = useState<'active' | 'archived'>('active');
  const [showModal, setShowModal] = useState(false);
  const [editingProject, setEditingProject] = useState<Project | null>(null);
  const [confirmDelete, setConfirmDelete] = useState<Project | null>(null);
  const [detailProject, setDetailProject] = useState<Project | null>(null);

  const [name, setName] = useState('');
  const [description, setDescription] = useState('');
  const [platformType, setPlatformType] = useState<PlatformType>('web');
  const [targetUrl, setTargetUrl] = useState('');
  const [packageName, setPackageName] = useState('');
  const [defaultMaxSec, setDefaultMaxSec] = useState(90);
  const [defaultScopes, setDefaultScopes] = useState<string[]>(['Basic functionality', 'Form validation', 'Error detection']);

  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const openCreateModal = () => {
    setEditingProject(null);
    setName('');
    setDescription('');
    setPlatformType('web');
    setTargetUrl('');
    setPackageName('');
    setDefaultMaxSec(90);
    setDefaultScopes(['Basic functionality', 'Form validation', 'Error detection']);
    setError(null);
    setShowModal(true);
  };

  const openEditModal = (p: Project) => {
    setEditingProject(p);
    setName(p.name);
    setDescription(p.description);
    setPlatformType(p.platform_type);
    setTargetUrl(p.target_url || '');
    setPackageName(p.package_name || '');
    setDefaultMaxSec(p.default_config?.max_execution_sec || 90);
    setDefaultScopes(p.default_config?.scopes || ['Basic functionality', 'Error detection']);
    setError(null);
    setShowModal(true);
  };

  const toggleScope = (scope: string) => {
    setDefaultScopes((prev) => (prev.includes(scope) ? prev.filter((s) => s !== scope) : [...prev, scope]));
  };

  const handleSave = async (e: React.FormEvent) => {
    e.preventDefault();
    if (demoMode) {
      setError('Demo Mode is read-only. Switch to Live Workspace to create or modify projects.');
      return;
    }
    setSubmitting(true);
    setError(null);
    try {
      const payload = {
        name,
        description,
        platform_type: platformType,
        target_url: targetUrl,
        package_name: packageName,
        default_config: {
          max_execution_sec: defaultMaxSec,
          scopes: defaultScopes,
        },
      };
      if (editingProject) {
        await onUpdateProject(editingProject.id, payload);
      } else {
        await onCreateProject(payload);
      }
      setShowModal(false);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to save project.');
    } finally {
      setSubmitting(false);
    }
  };

  const visibleProjects = projects.filter((p) => {
    const matchesArchive = filterMode === 'archived' ? p.archived : !p.archived;
    const q = searchQuery.trim().toLowerCase();
    const matchesSearch =
      !q ||
      p.name.toLowerCase().includes(q) ||
      p.description.toLowerCase().includes(q) ||
      (p.target_url || '').toLowerCase().includes(q) ||
      (p.package_name || '').toLowerCase().includes(q);
    return matchesArchive && matchesSearch;
  });

  return (
    <div className="space-y-6">
      {/* Header */}
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4">
        <div>
          <h1 className="font-display text-2xl font-semibold text-slate-100">Projects</h1>
          <p className="text-sm text-slate-400 mt-1">
            Configure Web URLs, Android APK targets, and default autonomous testing profiles.
          </p>
        </div>

        <div className="flex items-center gap-3">
          <div className="flex items-center gap-1 p-1 bg-[#0D1322] border border-slate-800 rounded-lg">
            <button
              type="button"
              onClick={() => setFilterMode('active')}
              className={`px-3 py-1.5 text-xs font-medium rounded-md transition-colors ${
                filterMode === 'active' ? 'bg-[#17223B] text-slate-100' : 'text-slate-400 hover:text-slate-200'
              }`}
            >
              Active
            </button>
            <button
              type="button"
              onClick={() => setFilterMode('archived')}
              className={`px-3 py-1.5 text-xs font-medium rounded-md transition-colors ${
                filterMode === 'archived' ? 'bg-[#17223B] text-slate-100' : 'text-slate-400 hover:text-slate-200'
              }`}
            >
              Archived
            </button>
          </div>

          <button
            type="button"
            disabled={demoMode}
            onClick={openCreateModal}
            className="flex items-center gap-1.5 px-4 py-2 bg-blue-600 hover:bg-blue-500 disabled:opacity-50 text-white text-xs font-medium rounded-lg transition-colors whitespace-nowrap"
          >
            <FolderPlus className="w-3.5 h-3.5" />
            <span>New Project</span>
          </button>
        </div>
      </div>

      {/* Project List */}
      {visibleProjects.length === 0 ? (
        <div className="bg-[#0D1322] border border-slate-800/90 rounded-xl p-10 text-center">
          <p className="text-sm font-medium text-slate-200">
            {filterMode === 'archived' ? 'No archived projects' : 'No projects found'}
          </p>
          <p className="text-xs text-slate-500 mt-1">
            {demoMode
              ? 'Demo projects are read-only.'
              : 'Create a project to store target endpoints, testing scope defaults, and execution history.'}
          </p>
          {!demoMode && filterMode === 'active' && (
            <button
              type="button"
              onClick={openCreateModal}
              className="mt-4 px-4 py-2 bg-blue-600 hover:bg-blue-500 text-white text-xs font-medium rounded-lg"
            >
              Create Project
            </button>
          )}
        </div>
      ) : (
        <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
          {visibleProjects.map((project) => (
            <div
              key={project.id}
              className="bg-[#0D1322] border border-slate-800/90 rounded-xl p-5 flex flex-col justify-between gap-4"
            >
              <div>
                <div className="flex items-start justify-between gap-3">
                  <div className="min-w-0">
                    <button
                      type="button"
                      onClick={() => setDetailProject(project)}
                      className="text-left font-display text-base font-semibold text-slate-100 hover:text-blue-400 transition-colors truncate block"
                    >
                      {project.name}
                    </button>
                    <div className="text-xs text-slate-400 mt-1 flex flex-wrap items-center gap-2">
                      <span className="font-mono uppercase text-slate-300">{project.platform_type}</span>
                      <span aria-hidden="true">·</span>
                      <span className="font-mono tabular-nums">{project.session_count ?? 0} sessions</span>
                      <span aria-hidden="true">·</span>
                      <span className="font-mono tabular-nums">{project.open_bug_count ?? 0} open issues</span>
                    </div>
                  </div>
                </div>

                {project.description && (
                  <p className="text-xs text-slate-400 mt-3 line-clamp-2 leading-relaxed">{project.description}</p>
                )}

                <div className="mt-3 text-xs font-mono text-slate-400 space-y-1">
                  {project.target_url && <div className="truncate">Web: {project.target_url}</div>}
                  {project.package_name && <div className="truncate">APK: {project.package_name}</div>}
                </div>
              </div>

              <div className="pt-3 border-t border-slate-800/80 flex items-center justify-between gap-2">
                <button
                  type="button"
                  onClick={() => onLaunchTest(project.id)}
                  className="flex items-center gap-1.5 px-3 py-1.5 bg-blue-600 hover:bg-blue-500 text-white text-xs font-medium rounded-lg transition-colors"
                >
                  <Play className="w-3.5 h-3.5" />
                  <span>New Test</span>
                </button>

                {!demoMode && (
                  <div className="flex items-center gap-1">
                    <button
                      type="button"
                      onClick={() => openEditModal(project)}
                      title="Edit project"
                      className="p-2 text-slate-400 hover:text-slate-100 hover:bg-slate-800/60 rounded-lg transition-colors"
                    >
                      <Edit3 className="w-3.5 h-3.5" />
                    </button>
                    <button
                      type="button"
                      onClick={() => onUpdateProject(project.id, { archived: !project.archived })}
                      title={project.archived ? 'Restore project' : 'Archive project'}
                      className="p-2 text-slate-400 hover:text-slate-100 hover:bg-slate-800/60 rounded-lg transition-colors"
                    >
                      {project.archived ? <ArchiveRestore className="w-3.5 h-3.5" /> : <Archive className="w-3.5 h-3.5" />}
                    </button>
                    <button
                      type="button"
                      onClick={() => setConfirmDelete(project)}
                      title="Delete project"
                      className="p-2 text-slate-400 hover:text-red-400 hover:bg-red-950/30 rounded-lg transition-colors"
                    >
                      <Trash2 className="w-3.5 h-3.5" />
                    </button>
                  </div>
                )}
              </div>
            </div>
          ))}
        </div>
      )}

      {/* Project Detail Drawer Modal */}
      {detailProject && (
        <div className="fixed inset-0 z-50 bg-black/70 flex items-center justify-center p-4">
          <div className="bg-[#0D1322] border border-slate-800 rounded-xl w-full max-w-xl p-6 space-y-4">
            <div className="flex items-start justify-between">
              <div>
                <h2 className="font-display text-lg font-semibold text-slate-100">{detailProject.name}</h2>
                <div className="text-xs text-slate-400 mt-0.5 font-mono">
                  Created {new Date(detailProject.created_at).toLocaleDateString()} · {detailProject.platform_type.toUpperCase()}
                </div>
              </div>
              <button
                type="button"
                onClick={() => setDetailProject(null)}
                className="p-1.5 text-slate-400 hover:text-slate-100"
              >
                <X className="w-4 h-4" />
              </button>
            </div>
            <p className="text-xs text-slate-300 leading-relaxed">{detailProject.description || 'No description provided.'}</p>
            <div className="text-xs space-y-1.5 border-t border-slate-800 pt-3">
              <div>
                <span className="text-slate-500">Web Target: </span>
                <span className="font-mono text-slate-200">{detailProject.target_url || 'Not set'}</span>
              </div>
              <div>
                <span className="text-slate-500">Android Package: </span>
                <span className="font-mono text-slate-200">{detailProject.package_name || 'Not set'}</span>
              </div>
              <div>
                <span className="text-slate-500">Default Scopes: </span>
                <span className="text-slate-300">
                  {(detailProject.default_config?.scopes || []).join(', ') || 'Standard'}
                </span>
              </div>
            </div>

            <div className="border-t border-slate-800 pt-3">
              <div className="text-xs font-semibold text-slate-200 mb-2">Recent Project Sessions</div>
              {sessions.filter((s) => s.project_id === detailProject.id).length === 0 ? (
                <div className="text-xs text-slate-500">No sessions executed for this project yet.</div>
              ) : (
                <div className="space-y-1.5 max-h-40 overflow-y-auto">
                  {sessions
                    .filter((s) => s.project_id === detailProject.id)
                    .slice(0, 6)
                    .map((s) => (
                      <div key={s.id} className="text-xs flex items-center justify-between py-1.5 border-b border-slate-800/50">
                        <span className="font-mono text-slate-300">{s.platform.toUpperCase()} · {s.status}</span>
                        <span className="font-mono tabular-nums text-slate-500">
                          {new Date(s.created_at).toLocaleString()}
                        </span>
                      </div>
                    ))}
                </div>
              )}
            </div>
          </div>
        </div>
      )}

      {/* Create / Edit Modal */}
      {showModal && (
        <div className="fixed inset-0 z-50 bg-black/70 flex items-center justify-center p-4 overflow-y-auto">
          <div className="bg-[#0D1322] border border-slate-800 rounded-xl w-full max-w-lg p-6">
            <div className="flex items-center justify-between mb-4">
              <h2 className="font-display text-lg font-semibold text-slate-100">
                {editingProject ? 'Edit Project' : 'Create Project'}
              </h2>
              <button type="button" onClick={() => setShowModal(false)} className="text-slate-400 hover:text-slate-100">
                <X className="w-4 h-4" />
              </button>
            </div>

            {error && (
              <div className="mb-4 p-3 rounded-lg bg-red-950/40 border border-red-900/60 text-xs text-red-300">
                {error}
              </div>
            )}

            <form onSubmit={handleSave} className="space-y-4">
              <div>
                <label className="block text-xs font-medium text-slate-300 mb-1.5">Project Name</label>
                <input
                  type="text"
                  required
                  value={name}
                  onChange={(e) => setName(e.target.value)}
                  placeholder="Acme Customer Portal"
                  className="w-full px-3 py-2 text-sm bg-[#070B14] border border-slate-800 rounded-lg text-slate-100 focus:outline-none focus:border-blue-500"
                />
              </div>

              <div>
                <label className="block text-xs font-medium text-slate-300 mb-1.5">Description</label>
                <textarea
                  rows={2}
                  value={description}
                  onChange={(e) => setDescription(e.target.value)}
                  placeholder="Core authentication, checkout, and account settings flows."
                  className="w-full px-3 py-2 text-sm bg-[#070B14] border border-slate-800 rounded-lg text-slate-100 focus:outline-none focus:border-blue-500"
                />
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
                <div>
                  <label className="block text-xs font-medium text-slate-300 mb-1.5">Platform Target</label>
                  <select
                    value={platformType}
                    onChange={(e) => setPlatformType(e.target.value as PlatformType)}
                    className="w-full px-3 py-2 text-sm bg-[#070B14] border border-slate-800 rounded-lg text-slate-100 focus:outline-none focus:border-blue-500"
                  >
                    <option value="web">Web Application</option>
                    <option value="android">Android Application</option>
                    <option value="both">Web + Android</option>
                  </select>
                </div>

                <div>
                  <label className="block text-xs font-medium text-slate-300 mb-1.5">Default Time Budget (sec)</label>
                  <input
                    type="number"
                    min={20}
                    max={240}
                    value={defaultMaxSec}
                    onChange={(e) => setDefaultMaxSec(Number(e.target.value))}
                    className="w-full px-3 py-2 text-sm font-mono bg-[#070B14] border border-slate-800 rounded-lg text-slate-100 focus:outline-none focus:border-blue-500"
                  />
                </div>
              </div>

              {(platformType === 'web' || platformType === 'both') && (
                <div>
                  <label className="block text-xs font-medium text-slate-300 mb-1.5">Default Website URL</label>
                  <input
                    type="url"
                    value={targetUrl}
                    onChange={(e) => setTargetUrl(e.target.value)}
                    placeholder="https://staging.example.com"
                    className="w-full px-3 py-2 text-sm font-mono bg-[#070B14] border border-slate-800 rounded-lg text-slate-100 focus:outline-none focus:border-blue-500"
                  />
                </div>
              )}

              {(platformType === 'android' || platformType === 'both') && (
                <div>
                  <label className="block text-xs font-medium text-slate-300 mb-1.5">Android Package ID</label>
                  <input
                    type="text"
                    value={packageName}
                    onChange={(e) => setPackageName(e.target.value)}
                    placeholder="com.company.app"
                    className="w-full px-3 py-2 text-sm font-mono bg-[#070B14] border border-slate-800 rounded-lg text-slate-100 focus:outline-none focus:border-blue-500"
                  />
                </div>
              )}

              <div>
                <div className="text-xs font-medium text-slate-300 mb-2">Default Testing Scope</div>
                <div className="flex flex-wrap gap-2">
                  {DEFAULT_SCOPES.map((sc) => {
                    const checked = defaultScopes.includes(sc);
                    return (
                      <button
                        key={sc}
                        type="button"
                        onClick={() => toggleScope(sc)}
                        className={`px-2.5 py-1.5 rounded-lg text-xs border transition-colors ${
                          checked
                            ? 'bg-blue-600/20 border-blue-500/50 text-blue-300'
                            : 'bg-[#070B14] border-slate-800 text-slate-400 hover:text-slate-200'
                        }`}
                      >
                        {sc}
                      </button>
                    );
                  })}
                </div>
              </div>

              <div className="flex justify-end gap-2 pt-2">
                <button
                  type="button"
                  onClick={() => setShowModal(false)}
                  className="px-4 py-2 text-xs font-medium text-slate-300 hover:text-slate-100 bg-[#070B14] border border-slate-800 rounded-lg"
                >
                  Cancel
                </button>
                <button
                  type="submit"
                  disabled={submitting}
                  className="px-4 py-2 text-xs font-medium bg-blue-600 hover:bg-blue-500 disabled:opacity-60 text-white rounded-lg"
                >
                  {submitting ? 'Saving...' : editingProject ? 'Save Changes' : 'Create Project'}
                </button>
              </div>
            </form>
          </div>
        </div>
      )}

      {/* Delete Confirmation Modal */}
      {confirmDelete && (
        <div className="fixed inset-0 z-50 bg-black/70 flex items-center justify-center p-4">
          <div className="bg-[#0D1322] border border-slate-800 rounded-xl w-full max-w-md p-6 space-y-4">
            <h2 className="font-display text-lg font-semibold text-slate-100">Delete Project</h2>
            <p className="text-xs text-slate-300 leading-relaxed">
              Permanently delete <strong className="text-slate-100">{confirmDelete.name}</strong> along with all associated test sessions, screenshots, and discovered bugs? This action cannot be undone.
            </p>
            <div className="flex justify-end gap-2">
              <button
                type="button"
                onClick={() => setConfirmDelete(null)}
                className="px-4 py-2 text-xs font-medium text-slate-300 bg-[#070B14] border border-slate-800 rounded-lg"
              >
                Cancel
              </button>
              <button
                type="button"
                onClick={async () => {
                  await onDeleteProject(confirmDelete.id);
                  setConfirmDelete(null);
                }}
                className="px-4 py-2 text-xs font-medium bg-red-600 hover:bg-red-500 text-white rounded-lg"
              >
                Confirm Delete
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
};
