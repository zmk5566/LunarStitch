import { useEffect, useMemo, useState } from 'react';
import type { StudioExample } from './examples.ts';
import {
  formatRelativeTime,
  formatRetentionCountdown,
  type GuestProjectDomain,
  type GuestProjectSummary,
  type GuestWorkspaceIndex,
} from './workspace-projects.ts';

interface HomeLauncherModalProps {
  open: boolean;
  examples: StudioExample[];
  guestIndex: GuestWorkspaceIndex;
  activeExampleId: string;
  activeGuestProjectId: string | null;
  templateModified: boolean;
  expiredNoticeCount: number;
  onClose: () => void;
  onOpenExample: (exampleId: string) => void;
  onStartCopyFromExample: (exampleId: string) => void;
  onOpenGuestProject: (projectId: string) => void;
  onSaveCurrentToGuest: () => void;
  onRenameGuestProject: (projectId: string, nextName: string) => void;
  onDuplicateGuestProject: (projectId: string) => void;
  onTogglePinGuestProject: (projectId: string) => void;
  onExportGuestProject: (projectId: string) => void;
  onDeleteGuestProject: (projectId: string) => void;
  onClearAllGuestProjects: () => void;
  onToggleAutoClean120h: () => void;
  onImportProjectFile: () => void;
  onImportDxfFile: () => void;
}

type FilterTab = 'all' | GuestProjectDomain;

function domainLabel(domain: GuestProjectDomain): string {
  if (domain === 'pets') return 'Pets';
  if (domain === 'leather') return 'Leathercraft';
  return 'Apparel';
}

/**
 * Frosted-glass Studio Home / Launcher overlay floating cleanly over the live 3D+2D Studio canvas.
 * Clearly separates read-only Starter Examples (official templates) from Guest Local Projects
 * (browser OPFS workspace with transparent 120h inactivity auto-clean & one-click .lunarproj export).
 */
export function HomeLauncherModal({
  open,
  examples,
  guestIndex,
  activeExampleId,
  activeGuestProjectId,
  templateModified,
  expiredNoticeCount,
  onClose,
  onOpenExample,
  onStartCopyFromExample,
  onOpenGuestProject,
  onSaveCurrentToGuest,
  onRenameGuestProject,
  onDuplicateGuestProject,
  onTogglePinGuestProject,
  onExportGuestProject,
  onDeleteGuestProject,
  onClearAllGuestProjects,
  onToggleAutoClean120h,
  onImportProjectFile,
  onImportDxfFile,
}: HomeLauncherModalProps) {
  const [categoryFilter, setCategoryFilter] = useState<FilterTab>('all');
  const [renamingId, setRenamingId] = useState<string | null>(null);
  const [renameDraft, setRenameDraft] = useState('');
  const [confirmClearAll, setConfirmClearAll] = useState(false);

  useEffect(() => {
    if (!open) {
      setRenamingId(null);
      setConfirmClearAll(false);
      return;
    }
    const onKey = (ev: KeyboardEvent) => {
      if (ev.key === 'Escape') {
        if (renamingId) {
          setRenamingId(null);
        } else {
          onClose();
        }
      }
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [open, renamingId, onClose]);

  const counts = useMemo(() => {
    let apparel = 0;
    let pets = 0;
    let leather = 0;
    for (const ex of examples) {
      if (ex.domain === 'pets') pets += 1;
      else if (ex.domain === 'leather') leather += 1;
      else apparel += 1;
    }
    return { all: examples.length, apparel, pets, leather };
  }, [examples]);

  const filteredExamples = useMemo(() => {
    if (categoryFilter === 'all') return examples;
    return examples.filter((e) => e.domain === categoryFilter);
  }, [examples, categoryFilter]);

  if (!open) return null;

  const nowMs = Date.now();

  const commitRename = (projId: string) => {
    const trimmed = renameDraft.trim();
    if (trimmed) {
      onRenameGuestProject(projId, trimmed);
    }
    setRenamingId(null);
  };

  return (
    <div
      className="home-launcher-backdrop"
      role="dialog"
      aria-modal="true"
      aria-label="LunarStitch Studio Home and Templates"
      onMouseDown={(e) => {
        if (e.target === e.currentTarget) onClose();
      }}
    >
      <div className="home-launcher-shell">
        {/* Top Studio Launcher Header */}
        <div className="home-launcher-header">
          <div className="home-launcher-brand">
            <div className="home-launcher-title-row">
              <h2>LunarStitch Studio</h2>
              <span
                className="home-guest-badge"
                title="No account required — projects are stored locally in this browser's OPFS workspace."
              >
                Guest Mode · Local Browser
              </span>
            </div>
            <p className="home-launcher-subtitle">
              Pick a read-only Starter Example to explore freely, or manage your saved Guest projects.
            </p>
          </div>

          <div className="home-launcher-header-actions">
            <button
              type="button"
              className={`home-pill-toggle ${guestIndex.autoClean120h ? 'active' : ''}`}
              onClick={onToggleAutoClean120h}
              title={
                guestIndex.autoClean120h
                  ? 'Auto-clean ON: inactive unpinned Guest projects expire after 120 hours (5 days) for shared lab safety. Click to turn off.'
                  : 'Auto-clean OFF: Guest projects stay in this browser until manually cleared. Click to enable 120h lab auto-clean.'
              }
            >
              <span className="home-pill-dot" />
              Auto-clean 120h
            </button>
            <button
              type="button"
              className="home-action-btn"
              onClick={() => {
                onClose();
                onImportProjectFile();
              }}
              title="Open a saved .lunarstitch.json project bundle into My Projects"
            >
              Open .lunarproj
            </button>
            <button
              type="button"
              className="home-action-btn"
              onClick={() => {
                onClose();
                onImportDxfFile();
              }}
              title="Import an AAMA / R12 DXF pattern file into My Projects"
            >
              Import DXF
            </button>
            <button
              type="button"
              className="home-close-btn"
              onClick={onClose}
              aria-label="Return to Studio canvas"
              title="Return to Studio canvas (Esc)"
            >
              Continue Canvas ✕
            </button>
          </div>
        </div>

        <div className="home-launcher-scroll">
          {expiredNoticeCount > 0 && (
            <div className="home-notice-banner">
              Cleaned up {expiredNoticeCount} inactive Guest{' '}
              {expiredNoticeCount === 1 ? 'project' : 'projects'} older than 120 hours. Export
              important designs as <code>.lunarproj</code> anytime to keep a permanent file copy.
            </div>
          )}

          {/* Section 1: My Projects (Guest Local Workspace) */}
          <section className="home-section" aria-label="My Guest Projects">
            <div className="home-section-head">
              <div className="home-section-title-group">
                <h3>My Projects</h3>
                <span className="home-count-pill">{guestIndex.projects.length}</span>
                <span className="home-section-hint">
                  Saved locally in this browser · Official templates never overwrite your work
                </span>
              </div>
              <div className="home-section-actions">
                {activeGuestProjectId === null && templateModified && (
                  <button
                    type="button"
                    className="home-save-current-btn"
                    onClick={onSaveCurrentToGuest}
                    title="Save your current edits on the active template into My Projects"
                  >
                    + Save Current Edits
                  </button>
                )}
                {guestIndex.projects.length > 0 && (
                  <button
                    type="button"
                    className={`home-text-danger-btn ${confirmClearAll ? 'confirming' : ''}`}
                    onClick={() => {
                      if (confirmClearAll) {
                        onClearAllGuestProjects();
                        setConfirmClearAll(false);
                      } else {
                        setConfirmClearAll(true);
                      }
                    }}
                    onBlur={() => setConfirmClearAll(false)}
                  >
                    {confirmClearAll ? 'Click again to clear all' : 'Clear Guest Data'}
                  </button>
                )}
              </div>
            </div>

            {guestIndex.projects.length === 0 ? (
              <div className="home-empty-projects">
                <span>
                  No saved Guest projects yet — open any <strong>Starter Example</strong> below to
                  experiment freely, or click <strong>Start My Copy</strong> /{' '}
                  <strong>Save Copy</strong> to store a working copy in this browser
                  {guestIndex.autoClean120h ? ' (kept for 120h after last edit)' : ''}.
                </span>
              </div>
            ) : (
              <div className="home-projects-grid">
                {guestIndex.projects.map((proj: GuestProjectSummary) => {
                  const isActive = activeGuestProjectId === proj.id;
                  const retention = formatRetentionCountdown(
                    Math.max(proj.lastOpenedAt, proj.updatedAt),
                    guestIndex.autoClean120h,
                    Boolean(proj.pinned),
                    nowMs,
                  );
                  const isRenaming = renamingId === proj.id;

                  return (
                    <div
                      key={proj.id}
                      data-home-guest-project={proj.id}
                      className={`home-project-card ${isActive ? 'active' : ''}`}
                      onClick={() => {
                        if (!isRenaming) onOpenGuestProject(proj.id);
                      }}
                    >
                      <div className="home-card-top">
                        <span className={`home-domain-pill domain-${proj.domain}`}>
                          {domainLabel(proj.domain)}
                        </span>
                        <span
                          className={`home-retention-pill ${
                            proj.pinned
                              ? 'pinned'
                              : retention.isUrgent
                                ? 'urgent'
                                : 'normal'
                          }`}
                          title={
                            proj.pinned
                              ? 'Pinned locally — exempt from 120h auto-clean'
                              : guestIndex.autoClean120h
                                ? 'Inactive Guest projects auto-clean after 120h; export .lunarproj to keep permanently'
                                : 'Stored locally in this browser'
                          }
                        >
                          {retention.label}
                        </span>
                      </div>

                      {isRenaming ? (
                        <input
                          type="text"
                          className="home-rename-input"
                          value={renameDraft}
                          autoFocus
                          onClick={(e) => e.stopPropagation()}
                          onChange={(e) => setRenameDraft(e.target.value)}
                          onBlur={() => commitRename(proj.id)}
                          onKeyDown={(e) => {
                            if (e.key === 'Enter') commitRename(proj.id);
                            if (e.key === 'Escape') setRenamingId(null);
                          }}
                        />
                      ) : (
                        <div className="home-project-name">
                          <span>{proj.name}</span>
                          {isActive && <span className="home-open-dot" title="Currently open" />}
                        </div>
                      )}

                      <div className="home-project-meta">
                        <span>Edited {formatRelativeTime(proj.updatedAt, nowMs)}</span>
                        <div
                          className="home-card-hover-actions"
                          onClick={(e) => e.stopPropagation()}
                        >
                          <button
                            type="button"
                            className={`home-mini-icon-btn ${proj.pinned ? 'active' : ''}`}
                            title={proj.pinned ? 'Unpin (allow 120h auto-clean)' : 'Keep locally (exempt from 120h auto-clean)'}
                            aria-label={proj.pinned ? 'Unpin project' : 'Pin project locally'}
                            onClick={() => onTogglePinGuestProject(proj.id)}
                          >
                            ★
                          </button>
                          <button
                            type="button"
                            className="home-mini-icon-btn"
                            title="Export .lunarproj bundle file"
                            aria-label="Export project file"
                            onClick={() => onExportGuestProject(proj.id)}
                          >
                            ⬇
                          </button>
                          <button
                            type="button"
                            className="home-mini-icon-btn"
                            title="Rename project"
                            aria-label="Rename project"
                            onClick={() => {
                              setRenamingId(proj.id);
                              setRenameDraft(proj.name);
                            }}
                          >
                            ✎
                          </button>
                          <button
                            type="button"
                            className="home-mini-icon-btn"
                            title="Duplicate project"
                            aria-label="Duplicate project"
                            onClick={() => onDuplicateGuestProject(proj.id)}
                          >
                            ⧉
                          </button>
                          <button
                            type="button"
                            className="home-mini-icon-btn danger"
                            title="Delete project"
                            aria-label="Delete project"
                            onClick={() => onDeleteGuestProject(proj.id)}
                          >
                            ✕
                          </button>
                        </div>
                      </div>
                    </div>
                  );
                })}
              </div>
            )}
          </section>

          {/* Section 2: Starter Examples (Read-Only Official Gallery) */}
          <section className="home-section" aria-label="Starter Examples">
            <div className="home-section-head">
              <div className="home-section-title-group">
                <h3>Starter Examples</h3>
                <span className="home-section-hint">
                  Read-only templates — always fresh, never overwritten by browser edits
                </span>
              </div>
              <div className="home-filter-tabs" role="tablist" aria-label="Filter starter examples">
                {(
                  [
                    ['all', `All (${counts.all})`],
                    ['apparel', `Apparel (${counts.apparel})`],
                    ['pets', `Pets (${counts.pets})`],
                    ['leather', `Leathercraft (${counts.leather})`],
                  ] as const
                ).map(([key, label]) => (
                  <button
                    key={key}
                    type="button"
                    role="tab"
                    aria-selected={categoryFilter === key}
                    className={`home-filter-tab ${categoryFilter === key ? 'active' : ''}`}
                    onClick={() => setCategoryFilter(key)}
                  >
                    {label}
                  </button>
                ))}
              </div>
            </div>

            <div className="home-examples-grid">
              {filteredExamples.map((ex) => {
                const isCurrentTemplate =
                  activeGuestProjectId === null && activeExampleId === ex.id;
                return (
                  <div
                    key={ex.id}
                    data-home-example={ex.id}
                    className={`home-example-card ${isCurrentTemplate ? 'active' : ''}`}
                    onClick={() => onOpenExample(ex.id)}
                  >
                    <div className="home-card-top">
                      <span className={`home-domain-pill domain-${ex.domain}`}>
                        {domainLabel(ex.domain)}
                      </span>
                      <span className="home-template-tag">
                        {isCurrentTemplate
                          ? templateModified
                            ? 'Open · Modified'
                            : 'Open'
                          : 'Template'}
                      </span>
                    </div>

                    <h4 className="home-example-title">{ex.label}</h4>
                    <p className="home-example-desc">{ex.description}</p>

                    <ul className="home-example-highlights">
                      {ex.highlights.slice(0, 2).map((h) => (
                        <li key={h}>{h}</li>
                      ))}
                    </ul>

                    <div
                      className="home-example-footer"
                      onClick={(e) => e.stopPropagation()}
                    >
                      <button
                        type="button"
                        className="home-example-btn primary"
                        onClick={() => onOpenExample(ex.id)}
                      >
                        Open Template
                      </button>
                      <button
                        type="button"
                        className="home-example-btn"
                        onClick={() => onStartCopyFromExample(ex.id)}
                        title="Create an editable Guest copy in My Projects"
                      >
                        Start My Copy
                      </button>
                    </div>
                  </div>
                );
              })}
            </div>
          </section>
        </div>

        {/* Minimal Footer Onboarding Hint */}
        <div className="home-launcher-footer">
          <div className="home-guide-steps">
            <span>
              <strong>1.</strong> Explore any read-only template freely
            </span>
            <span className="home-sep">·</span>
            <span>
              <strong>2.</strong> Sculpt in Draft &amp; test fit in Live / Settle 3D
            </span>
            <span className="home-sep">·</span>
            <span>
              <strong>3.</strong> Export 1:1 PDF / DXF or save a <code>.lunarproj</code> file
            </span>
          </div>
          <span className="home-footer-note">
            No sign-in required · Press <kbd>Esc</kbd> to return to canvas
          </span>
        </div>
      </div>
    </div>
  );
}
