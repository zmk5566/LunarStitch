import { useEffect, useMemo, useRef, useState } from 'react';
import type { StudioExample } from './examples.ts';
import './home-launcher.css';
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
type ShowcaseTarget = { kind: 'guest'; id: string } | { kind: 'example'; id: string };
type StageMode = '3d' | '2d';

function domainLabel(domain: GuestProjectDomain): string {
  if (domain === 'pets') return 'Pets';
  if (domain === 'leather') return 'Leather';
  return 'Apparel';
}

function firstSentence(text: string): string {
  const cleaned = text.trim();
  const idx = cleaned.indexOf('. ');
  if (idx > 24 && idx < 170) return cleaned.slice(0, idx + 1);
  return cleaned;
}

function example3dPreviewUrl(id: string): string {
  return `./previews/${id}-3d.webp`;
}

function example2dPreviewUrl(id: string): string {
  return `./previews/${id}-2d.svg`;
}

/**
 * B2 Split Showcase Home Launcher:
 * - Quiet, scannable left directory (My Projects hidden when empty + Starter Examples).
 * - Generous right editorial stage spotlighting 1 garment/project at a time with
 *   real 3D studio photography + interactive 2D architectural pattern blueprint inset.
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
  const [selected, setSelected] = useState<ShowcaseTarget>(() =>
    activeGuestProjectId
      ? { kind: 'guest', id: activeGuestProjectId }
      : { kind: 'example', id: activeExampleId || examples[0]?.id || '' },
  );
  const [stageMode, setStageMode] = useState<StageMode>('3d');
  const [importMenuOpen, setImportMenuOpen] = useState(false);
  const [guestMenuOpen, setGuestMenuOpen] = useState(false);
  const [renamingId, setRenamingId] = useState<string | null>(null);
  const [renameDraft, setRenameDraft] = useState('');
  const [confirmClearAll, setConfirmClearAll] = useState(false);

  const importWrapRef = useRef<HTMLDivElement | null>(null);
  const guestFooterRef = useRef<HTMLDivElement | null>(null);

  // Sync focused item cleanly whenever the modal opens
  useEffect(() => {
    if (!open) {
      setImportMenuOpen(false);
      setGuestMenuOpen(false);
      setRenamingId(null);
      setConfirmClearAll(false);
      return;
    }
    setStageMode('3d');
    if (activeGuestProjectId && guestIndex.projects.some((p) => p.id === activeGuestProjectId)) {
      setSelected({ kind: 'guest', id: activeGuestProjectId });
    } else {
      setSelected({ kind: 'example', id: activeExampleId || examples[0]?.id || '' });
    }
  }, [open, activeGuestProjectId, activeExampleId]);

  const filteredGuests = useMemo(() => {
    if (categoryFilter === 'all') return guestIndex.projects;
    return guestIndex.projects.filter((p) => p.domain === categoryFilter);
  }, [guestIndex.projects, categoryFilter]);

  const filteredExamples = useMemo(() => {
    if (categoryFilter === 'all') return examples;
    return examples.filter((e) => e.domain === categoryFilter);
  }, [examples, categoryFilter]);

  const visibleItems = useMemo<ShowcaseTarget[]>(() => {
    return [
      ...filteredGuests.map((p): ShowcaseTarget => ({ kind: 'guest', id: p.id })),
      ...filteredExamples.map((e): ShowcaseTarget => ({ kind: 'example', id: e.id })),
    ];
  }, [filteredGuests, filteredExamples]);

  // Keep selection valid if category filter changes or a Guest project is deleted
  useEffect(() => {
    if (!open || visibleItems.length === 0) return;
    const stillVisible = visibleItems.some(
      (item) => item.kind === selected.kind && item.id === selected.id,
    );
    if (!stillVisible) {
      setSelected(visibleItems[0]);
    }
  }, [open, visibleItems, selected]);

  // Close popovers on outside click
  useEffect(() => {
    if (!open || (!importMenuOpen && !guestMenuOpen)) return;
    const onDown = (ev: MouseEvent) => {
      const target = ev.target as Node;
      if (importMenuOpen && importWrapRef.current && !importWrapRef.current.contains(target)) {
        setImportMenuOpen(false);
      }
      if (guestMenuOpen && guestFooterRef.current && !guestFooterRef.current.contains(target)) {
        setGuestMenuOpen(false);
        setConfirmClearAll(false);
      }
    };
    window.addEventListener('mousedown', onDown);
    return () => window.removeEventListener('mousedown', onDown);
  }, [open, importMenuOpen, guestMenuOpen]);

  // Keyboard navigation: ↑ / ↓ browse, Enter opens, Esc dismisses popovers or modal
  useEffect(() => {
    if (!open) return;
    const onKey = (ev: KeyboardEvent) => {
      if (renamingId) {
        if (ev.key === 'Escape') setRenamingId(null);
        return;
      }
      if (ev.key === 'Escape') {
        if (importMenuOpen || guestMenuOpen) {
          setImportMenuOpen(false);
          setGuestMenuOpen(false);
          return;
        }
        onClose();
        return;
      }
      if (visibleItems.length === 0) return;
      const curIdx = visibleItems.findIndex(
        (item) => item.kind === selected.kind && item.id === selected.id,
      );
      if (ev.key === 'ArrowDown') {
        ev.preventDefault();
        const nextIdx = curIdx < 0 ? 0 : (curIdx + 1) % visibleItems.length;
        setSelected(visibleItems[nextIdx]);
      } else if (ev.key === 'ArrowUp') {
        ev.preventDefault();
        const prevIdx = curIdx <= 0 ? visibleItems.length - 1 : curIdx - 1;
        setSelected(visibleItems[prevIdx]);
      } else if (ev.key === 'Enter' && document.activeElement?.tagName !== 'BUTTON') {
        ev.preventDefault();
        if (selected.kind === 'guest') onOpenGuestProject(selected.id);
        else onOpenExample(selected.id);
      }
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [
    open,
    renamingId,
    importMenuOpen,
    guestMenuOpen,
    visibleItems,
    selected,
    onClose,
    onOpenGuestProject,
    onOpenExample,
  ]);

  if (!open) return null;

  const nowMs = Date.now();
  const selectedGuest: GuestProjectSummary | null =
    selected.kind === 'guest'
      ? (guestIndex.projects.find((p) => p.id === selected.id) ?? null)
      : null;
  const selectedExample: StudioExample | null =
    selected.kind === 'example'
      ? (examples.find((e) => e.id === selected.id) ?? examples[0] ?? null)
      : null;

  const baseTemplateForGuest = selectedGuest?.sourceTemplateId
    ? (examples.find((e) => e.id === selectedGuest.sourceTemplateId) ?? null)
    : null;

  const hero3dUrl = selectedGuest
    ? (selectedGuest.thumbnailDataUrl ??
      (selectedGuest.sourceTemplateId
        ? example3dPreviewUrl(selectedGuest.sourceTemplateId)
        : null))
    : selectedExample
      ? example3dPreviewUrl(selectedExample.id)
      : null;

  const hero2dUrl = selectedGuest
    ? selectedGuest.sourceTemplateId
      ? example2dPreviewUrl(selectedGuest.sourceTemplateId)
      : null
    : selectedExample
      ? example2dPreviewUrl(selectedExample.id)
      : null;

  const effectiveStageMode: StageMode = stageMode === '2d' && hero2dUrl ? '2d' : '3d';

  const activeRetention = selectedGuest
    ? formatRetentionCountdown(
        Math.max(selectedGuest.lastOpenedAt, selectedGuest.updatedAt),
        guestIndex.autoClean120h,
        Boolean(selectedGuest.pinned),
        nowMs,
      )
    : null;

  const isSelectedCurrentlyOpen = selectedGuest
    ? activeGuestProjectId === selectedGuest.id
    : Boolean(selectedExample && activeGuestProjectId === null && activeExampleId === selectedExample.id);

  const commitRename = (projId: string) => {
    const trimmed = renameDraft.trim();
    if (trimmed) onRenameGuestProject(projId, trimmed);
    setRenamingId(null);
  };

  return (
    <div
      className="home-launcher-backdrop"
      role="dialog"
      aria-modal="true"
      aria-label="LunarStitch Studio Showcase"
      onMouseDown={(e) => {
        if (e.target === e.currentTarget) onClose();
      }}
    >
      <div className="home-launcher-shell">
        {/* Minimal 1-Line Top Bar */}
        <div className="home-topbar">
          <div className="home-wordmark">
            <span className="home-wordmark-dot" aria-hidden="true" />
            <span>LunarStitch</span>
            <span className="home-wordmark-sub">Studio</span>
          </div>

          <div className="home-topbar-actions">
            <div className="home-popover-wrap" ref={importWrapRef}>
              <button
                type="button"
                className={`home-quiet-btn ${importMenuOpen ? 'active' : ''}`}
                onClick={() => {
                  setImportMenuOpen((v) => !v);
                  setGuestMenuOpen(false);
                }}
                aria-expanded={importMenuOpen}
              >
                Import ▾
              </button>
              {importMenuOpen && (
                <div className="home-import-menu" role="menu">
                  <button
                    type="button"
                    role="menuitem"
                    className="home-menu-item"
                    onClick={() => {
                      setImportMenuOpen(false);
                      onClose();
                      onImportProjectFile();
                    }}
                  >
                    <span>Open Project…</span>
                    <span className="home-menu-hint">.lunarproj</span>
                  </button>
                  <button
                    type="button"
                    role="menuitem"
                    className="home-menu-item"
                    onClick={() => {
                      setImportMenuOpen(false);
                      onClose();
                      onImportDxfFile();
                    }}
                  >
                    <span>Import Pattern…</span>
                    <span className="home-menu-hint">.dxf</span>
                  </button>
                </div>
              )}
            </div>

            <button
              type="button"
              className="home-icon-close"
              onClick={onClose}
              aria-label="Return to Studio canvas"
              title="Return to Studio canvas (Esc)"
            >
              ✕
            </button>
          </div>
        </div>

        {/* 2-Column Split Body */}
        <div className="home-split-body">
          {/* Left Column: Minimalist Scannable Directory */}
          <aside className="home-nav-col" aria-label="Projects and starter examples">
            <div className="home-filter-strip" role="tablist" aria-label="Filter by category">
              {(
                [
                  ['all', 'All'],
                  ['apparel', 'Apparel'],
                  ['pets', 'Pets'],
                  ['leather', 'Leather'],
                ] as const
              ).map(([key, label]) => (
                <button
                  key={key}
                  type="button"
                  role="tab"
                  aria-selected={categoryFilter === key}
                  className={`home-filter-pill ${categoryFilter === key ? 'active' : ''}`}
                  onClick={() => setCategoryFilter(key)}
                >
                  {label}
                </button>
              ))}
            </div>

            <div className="home-nav-list">
              {/* My Projects — completely hidden when empty for zero clutter */}
              {filteredGuests.length > 0 && (
                <div className="home-nav-group">
                  <div className="home-nav-group-label">
                    <span>My Projects</span>
                    <span>{filteredGuests.length}</span>
                  </div>
                  {filteredGuests.map((proj) => {
                    const isSel = selected.kind === 'guest' && selected.id === proj.id;
                    const isLive = activeGuestProjectId === proj.id;
                    const ret = formatRetentionCountdown(
                      Math.max(proj.lastOpenedAt, proj.updatedAt),
                      guestIndex.autoClean120h,
                      Boolean(proj.pinned),
                      nowMs,
                    );
                    const thumb =
                      proj.thumbnailDataUrl ??
                      (proj.sourceTemplateId ? example3dPreviewUrl(proj.sourceTemplateId) : null);

                    return (
                      <button
                        key={proj.id}
                        type="button"
                        data-home-guest-project={proj.id}
                        className={`home-nav-row ${isSel ? 'selected' : ''}`}
                        onClick={() => {
                          setSelected({ kind: 'guest', id: proj.id });
                          setRenamingId(null);
                        }}
                        onDoubleClick={() => onOpenGuestProject(proj.id)}
                      >
                        <span className="home-nav-thumb">
                          {thumb ? (
                            <img src={thumb} alt="" loading="lazy" />
                          ) : (
                            <span className="home-nav-thumb-fallback">L</span>
                          )}
                        </span>
                        <span className="home-nav-row-text">
                          <span className="home-nav-row-title">{proj.name}</span>
                          <span className="home-nav-row-sub">
                            {proj.pinned ? '★ Kept' : (
                              <span className={ret.isUrgent ? 'urgent-text' : ''}>{ret.label}</span>
                            )}
                          </span>
                        </span>
                        {isLive && <span className="home-nav-open-dot" title="Currently open" />}
                      </button>
                    );
                  })}
                </div>
              )}

              {/* Starter Examples */}
              {filteredExamples.length > 0 && (
                <div className="home-nav-group">
                  <div className="home-nav-group-label">
                    <span>Starter Examples</span>
                    <span>{filteredExamples.length}</span>
                  </div>
                  {filteredExamples.map((ex) => {
                    const isSel = selected.kind === 'example' && selected.id === ex.id;
                    const isLive = activeGuestProjectId === null && activeExampleId === ex.id;
                    return (
                      <button
                        key={ex.id}
                        type="button"
                        data-home-example={ex.id}
                        className={`home-nav-row ${isSel ? 'selected' : ''}`}
                        onClick={() => {
                          setSelected({ kind: 'example', id: ex.id });
                          setRenamingId(null);
                        }}
                        onDoubleClick={() => onOpenExample(ex.id)}
                      >
                        <span className="home-nav-thumb">
                          <img src={example3dPreviewUrl(ex.id)} alt="" loading="lazy" />
                        </span>
                        <span className="home-nav-row-text">
                          <span className="home-nav-row-title">{ex.label}</span>
                          {categoryFilter === 'all' && (
                            <span className="home-nav-row-sub">{domainLabel(ex.domain)}</span>
                          )}
                        </span>
                        {isLive && <span className="home-nav-open-dot" title="Currently open" />}
                      </button>
                    );
                  })}
                </div>
              )}
            </div>

            {/* Quiet Bottom-Left Guest Storage Popover Trigger */}
            <div className="home-nav-footer" ref={guestFooterRef}>
              <button
                type="button"
                className={`home-guest-status-trigger ${guestMenuOpen ? 'active' : ''}`}
                onClick={() => {
                  setGuestMenuOpen((v) => !v);
                  setImportMenuOpen(false);
                }}
                aria-expanded={guestMenuOpen}
                title="Local Guest workspace retention settings"
              >
                <span className="home-guest-status-left">
                  <span
                    className={`home-status-dot ${expiredNoticeCount > 0 ? 'notice' : ''}`}
                    aria-hidden="true"
                  />
                  <span>
                    {guestIndex.autoClean120h
                      ? 'Guest · 120h auto-clean'
                      : 'Guest · Local browser'}
                  </span>
                </span>
                <span>▾</span>
              </button>

              {guestMenuOpen && (
                <div className="home-guest-popover" role="dialog" aria-label="Guest storage settings">
                  <p className="home-guest-pop-note">
                    No sign-in required. Templates stay read-only; saved copies live in this
                    browser&apos;s OPFS workspace.
                  </p>
                  {expiredNoticeCount > 0 && (
                    <div className="home-guest-pop-notice">
                      Cleaned up {expiredNoticeCount} inactive Guest{' '}
                      {expiredNoticeCount === 1 ? 'project' : 'projects'} older than 120h.
                    </div>
                  )}
                  <button
                    type="button"
                    className="home-guest-toggle-row"
                    onClick={onToggleAutoClean120h}
                  >
                    <span>Auto-clean after 120h</span>
                    <span className={`home-switch-pill ${guestIndex.autoClean120h ? 'on' : ''}`}>
                      {guestIndex.autoClean120h ? 'ON' : 'OFF'}
                    </span>
                  </button>
                  {guestIndex.projects.length > 0 && (
                    <button
                      type="button"
                      className={`home-clear-danger-btn ${confirmClearAll ? 'confirming' : ''}`}
                      onClick={() => {
                        if (confirmClearAll) {
                          onClearAllGuestProjects();
                          setConfirmClearAll(false);
                          setGuestMenuOpen(false);
                        } else {
                          setConfirmClearAll(true);
                        }
                      }}
                    >
                      {confirmClearAll
                        ? 'Click again to delete all Guest copies'
                        : `Clear Guest Data (${guestIndex.projects.length})`}
                    </button>
                  )}
                </div>
              )}
            </div>
          </aside>

          {/* Right Column: Large Editorial 3D + 2D Visual Showcase */}
          <section className="home-showcase-col" aria-label="Selected design preview">
            <div className={`home-visual-stage mode-${effectiveStageMode}`}>
              {/* Floating Top-Left Subtle Metadata */}
              <div className="home-stage-badges">
                {(selectedGuest || selectedExample) && (
                  <span
                    className={`home-stage-pill domain-${
                      selectedGuest ? selectedGuest.domain : selectedExample!.domain
                    }`}
                  >
                    {domainLabel(selectedGuest ? selectedGuest.domain : selectedExample!.domain)}
                  </span>
                )}
                {selectedGuest && activeRetention && (
                  <span
                    className={`home-stage-pill ${
                      selectedGuest.pinned
                        ? 'status-live'
                        : activeRetention.isUrgent
                          ? 'status-urgent'
                          : 'status-muted'
                    }`}
                  >
                    {activeRetention.label}
                  </span>
                )}
                {!selectedGuest && isSelectedCurrentlyOpen && (
                  <span className="home-stage-pill status-live">
                    {templateModified ? 'Open · Modified' : 'Open'}
                  </span>
                )}
              </div>

              {/* Floating Top-Right 3D / 2D Toggle */}
              {hero3dUrl && hero2dUrl && (
                <div className="home-stage-switcher" role="group" aria-label="Preview view mode">
                  <button
                    type="button"
                    className={effectiveStageMode === '3d' ? 'active' : ''}
                    onClick={() => setStageMode('3d')}
                  >
                    3D
                  </button>
                  <button
                    type="button"
                    className={effectiveStageMode === '2d' ? 'active' : ''}
                    onClick={() => setStageMode('2d')}
                  >
                    2D Pattern
                  </button>
                </div>
              )}

              {/* Hero Image */}
              {effectiveStageMode === '3d' && hero3dUrl ? (
                <img
                  key={`3d-${selected.kind}-${selected.id}`}
                  className="home-hero-media"
                  src={hero3dUrl}
                  alt={
                    selectedGuest
                      ? `${selectedGuest.name} 3D preview`
                      : `${selectedExample?.label ?? 'Design'} 3D studio render`
                  }
                />
              ) : effectiveStageMode === '2d' && hero2dUrl ? (
                <img
                  key={`2d-${selected.kind}-${selected.id}`}
                  className="home-hero-media"
                  src={hero2dUrl}
                  alt={
                    selectedGuest
                      ? `${selectedGuest.name} 2D pattern blueprint`
                      : `${selectedExample?.label ?? 'Design'} 2D pattern blueprint`
                  }
                />
              ) : (
                <div className="home-hero-placeholder">3D preview updates on first save</div>
              )}

              {/* Tactile Floating Inset Card — click to swap 3D ↔ 2D */}
              {hero3dUrl && hero2dUrl && (
                <button
                  type="button"
                  className={`home-stage-inset ${
                    effectiveStageMode === '3d' ? 'inset-2d' : 'inset-3d'
                  }`}
                  onClick={() => setStageMode((m) => (m === '3d' ? '2d' : '3d'))}
                  title={
                    effectiveStageMode === '3d'
                      ? 'Switch to full 2D Pattern Blueprint'
                      : 'Switch back to 3D Studio Render'
                  }
                >
                  <img
                    src={effectiveStageMode === '3d' ? hero2dUrl : hero3dUrl}
                    alt={effectiveStageMode === '3d' ? '2D pattern inset' : '3D drape inset'}
                  />
                  <span className="home-inset-label">
                    {effectiveStageMode === '3d' ? '2D Pattern' : '3D Studio'}
                  </span>
                </button>
              )}
            </div>

            {/* Calm Editorial Title, 1-Line Caption & Actions */}
            {selectedGuest ? (
              <div className="home-editorial-meta">
                <div className="home-editorial-head">
                  {renamingId === selectedGuest.id ? (
                    <input
                      type="text"
                      className="home-rename-input"
                      value={renameDraft}
                      autoFocus
                      onChange={(e) => setRenameDraft(e.target.value)}
                      onBlur={() => commitRename(selectedGuest.id)}
                      onKeyDown={(e) => {
                        if (e.key === 'Enter') commitRename(selectedGuest.id);
                        if (e.key === 'Escape') setRenamingId(null);
                      }}
                    />
                  ) : (
                    <h2 className="home-editorial-title">{selectedGuest.name}</h2>
                  )}

                  <div className="home-guest-icon-bar">
                    <button
                      type="button"
                      className={`home-mini-icon-btn ${selectedGuest.pinned ? 'active' : ''}`}
                      title={
                        selectedGuest.pinned
                          ? 'Unpin (allow 120h auto-clean)'
                          : 'Keep locally (exempt from 120h auto-clean)'
                      }
                      aria-label={selectedGuest.pinned ? 'Unpin project' : 'Pin project locally'}
                      onClick={() => onTogglePinGuestProject(selectedGuest.id)}
                    >
                      ★
                    </button>
                    <button
                      type="button"
                      className="home-mini-icon-btn"
                      title="Rename project"
                      aria-label="Rename project"
                      onClick={() => {
                        setRenamingId(selectedGuest.id);
                        setRenameDraft(selectedGuest.name);
                      }}
                    >
                      ✎
                    </button>
                    <button
                      type="button"
                      className="home-mini-icon-btn"
                      title="Duplicate project"
                      aria-label="Duplicate project"
                      onClick={() => onDuplicateGuestProject(selectedGuest.id)}
                    >
                      ⧉
                    </button>
                    <button
                      type="button"
                      className="home-mini-icon-btn danger"
                      title="Delete project"
                      aria-label="Delete project"
                      onClick={() => onDeleteGuestProject(selectedGuest.id)}
                    >
                      ✕
                    </button>
                  </div>
                </div>

                <p className="home-editorial-desc">
                  Local Guest copy
                  {baseTemplateForGuest ? ` based on ${baseTemplateForGuest.label}` : ''} · Edited{' '}
                  {formatRelativeTime(selectedGuest.updatedAt, nowMs)}.
                </p>

                <div className="home-editorial-actions">
                  <div className="home-editorial-btn-group">
                    <button
                      type="button"
                      className="home-cta-primary"
                      onClick={() => onOpenGuestProject(selectedGuest.id)}
                    >
                      {isSelectedCurrentlyOpen ? 'Continue Project' : 'Open Project'}
                    </button>
                    <button
                      type="button"
                      className="home-cta-secondary"
                      onClick={() => onExportGuestProject(selectedGuest.id)}
                    >
                      Export .lunarproj
                    </button>
                  </div>
                  <span className="home-kbd-hint">
                    <kbd>↑</kbd> <kbd>↓</kbd> browse · <kbd>Esc</kbd> canvas
                  </span>
                </div>
              </div>
            ) : (
              selectedExample && (
                <div className="home-editorial-meta">
                  <div className="home-editorial-head">
                    <h2 className="home-editorial-title">{selectedExample.label}</h2>
                  </div>

                  <p className="home-editorial-desc">
                    {firstSentence(selectedExample.description)}
                  </p>

                  <div className="home-editorial-actions">
                    <div className="home-editorial-btn-group">
                      <button
                        type="button"
                        className="home-cta-primary"
                        onClick={() => onOpenExample(selectedExample.id)}
                      >
                        Open Template
                      </button>
                      <button
                        type="button"
                        className="home-cta-secondary"
                        onClick={() => onStartCopyFromExample(selectedExample.id)}
                      >
                        Start My Copy
                      </button>
                      {isSelectedCurrentlyOpen && templateModified && (
                        <button
                          type="button"
                          className="home-cta-ghost"
                          onClick={onSaveCurrentToGuest}
                        >
                          Save Current Edits
                        </button>
                      )}
                    </div>
                    <span className="home-kbd-hint">
                      <kbd>↑</kbd> <kbd>↓</kbd> browse · <kbd>Esc</kbd> canvas
                    </span>
                  </div>
                </div>
              )
            )}
          </section>
        </div>
      </div>
    </div>
  );
}
