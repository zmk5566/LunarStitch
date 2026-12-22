import { useEffect, useMemo, useRef, useState } from 'react';
import type { StudioExample } from './examples.ts';
import './home-launcher.css';
import {
  formatLocalizedRelativeTime,
  formatLocalizedRetention,
  LOCALE_OPTIONS,
  STUDIO_STRINGS,
  type StudioLocale,
} from './i18n.ts';
import { OnboardingSlides } from './OnboardingSlides.tsx';
import {
  type GuestProjectDomain,
  type GuestProjectSummary,
  type GuestWorkspaceIndex,
} from './workspace-projects.ts';

export type HomeLauncherMode = 'onboarding' | 'projects';

interface HomeLauncherModalProps {
  open: boolean;
  mode: HomeLauncherMode;
  locale: StudioLocale;
  examples: StudioExample[];
  guestIndex: GuestWorkspaceIndex;
  activeExampleId: string;
  activeGuestProjectId: string | null;
  templateModified: boolean;
  expiredNoticeCount: number;
  assistantConfigured?: boolean | null;
  onChangeLocale: (locale: StudioLocale) => void;
  onChangeMode: (mode: HomeLauncherMode) => void;
  onCompleteOnboarding: () => void;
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
 * Unified Frosted-Glass Studio Modal supporting two clean modes:
 * 1. `onboarding` (first-time visit or on-demand Guide):
 *    Steps 1–3: Visual vector + studio preview walkthrough of key interactions.
 *    Step 4: Seamless transition into the B2 Split Showcase to pick a starter project.
 * 2. `projects` (normal `⌂ LunarStitch` home switcher):
 *    Opens directly on the B2 Split Showcase (left directory + right 3D/2D visual stage).
 */
export function HomeLauncherModal({
  open,
  mode,
  locale,
  examples,
  guestIndex,
  activeExampleId,
  activeGuestProjectId,
  templateModified,
  expiredNoticeCount,
  assistantConfigured,
  onChangeLocale,
  onChangeMode,
  onCompleteOnboarding,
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
  const t = STUDIO_STRINGS[locale];
  const [onboardingStep, setOnboardingStep] = useState<0 | 1 | 2 | 3>(0);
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

  const showingGuideSlides = mode === 'onboarding' && onboardingStep < 3;

  // Reset step & focused item whenever modal opens or mode flips
  useEffect(() => {
    if (!open) {
      setImportMenuOpen(false);
      setGuestMenuOpen(false);
      setRenamingId(null);
      setConfirmClearAll(false);
      return;
    }
    setStageMode('3d');
    if (mode === 'onboarding') {
      setOnboardingStep(0);
    }
    if (activeGuestProjectId && guestIndex.projects.some((p) => p.id === activeGuestProjectId)) {
      setSelected({ kind: 'guest', id: activeGuestProjectId });
    } else {
      setSelected({ kind: 'example', id: activeExampleId || examples[0]?.id || '' });
    }
  }, [open, mode, activeGuestProjectId, activeExampleId]);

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

  useEffect(() => {
    if (!open || visibleItems.length === 0) return;
    const stillVisible = visibleItems.some(
      (item) => item.kind === selected.kind && item.id === selected.id,
    );
    if (!stillVisible) {
      setSelected(visibleItems[0]);
    }
  }, [open, visibleItems, selected]);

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

  const finishAndClose = () => {
    if (mode === 'onboarding') onCompleteOnboarding();
    onClose();
  };

  const handleChooseExample = (exampleId: string) => {
    if (mode === 'onboarding') onCompleteOnboarding();
    onOpenExample(exampleId);
  };

  const handleChooseCopyFromExample = (exampleId: string) => {
    if (mode === 'onboarding') onCompleteOnboarding();
    onStartCopyFromExample(exampleId);
  };

  const handleChooseGuestProject = (projectId: string) => {
    if (mode === 'onboarding') onCompleteOnboarding();
    onOpenGuestProject(projectId);
  };

  // Keyboard navigation across both Onboarding slides (←/→) and B2 Showcase (↑/↓/Enter)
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
        if (mode === 'onboarding') onCompleteOnboarding();
        onClose();
        return;
      }
      if (showingGuideSlides) {
        if (ev.key === 'ArrowRight') {
          ev.preventDefault();
          setOnboardingStep((s) => (s < 3 ? ((s + 1) as 0 | 1 | 2 | 3) : 3));
        } else if (ev.key === 'ArrowLeft') {
          ev.preventDefault();
          setOnboardingStep((s) => (s > 0 ? ((s - 1) as 0 | 1 | 2 | 3) : 0));
        }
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
        if (mode === 'onboarding') onCompleteOnboarding();
        if (selected.kind === 'guest') onOpenGuestProject(selected.id);
        else onOpenExample(selected.id);
      }
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [
    open,
    mode,
    showingGuideSlides,
    renamingId,
    importMenuOpen,
    guestMenuOpen,
    visibleItems,
    selected,
    onClose,
    onCompleteOnboarding,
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
    ? (selectedGuest.thumbnail2dDataUrl ??
      (selectedGuest.sourceTemplateId
        ? example2dPreviewUrl(selectedGuest.sourceTemplateId)
        : null))
    : selectedExample
      ? example2dPreviewUrl(selectedExample.id)
      : null;

  const effectiveStageMode: StageMode =
    stageMode === '2d' && hero2dUrl
      ? '2d'
      : hero3dUrl
        ? '3d'
        : hero2dUrl
          ? '2d'
          : '3d';

  const activeRetention = selectedGuest
    ? formatLocalizedRetention(
        Math.max(selectedGuest.lastOpenedAt, selectedGuest.updatedAt),
        guestIndex.autoClean120h,
        Boolean(selectedGuest.pinned),
        locale,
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
        if (e.target === e.currentTarget) finishAndClose();
      }}
    >
      <div className="home-launcher-shell">
        {/* Minimal 1-Line Top Bar with Live 4-Language Picker */}
        <div className="home-topbar">
          <div className="home-wordmark">
            <span className="home-wordmark-dot" aria-hidden="true" />
            <span>LunarStitch</span>
            <span className="home-wordmark-sub">{t.home.studioTag}</span>
            {mode === 'onboarding' && (
              <span className="onb-step-pill">
                {t.onboarding.stepLabel(onboardingStep + 1, 4)}
              </span>
            )}
          </div>

          <div className="home-topbar-actions">
            {/* Compact 4-Language Switcher (EN | 中文 | 한국어 | BM) */}
            <div
              className="home-locale-switcher"
              role="group"
              aria-label={t.header.languageTooltip}
            >
              {LOCALE_OPTIONS.map((opt) => (
                <button
                  key={opt.code}
                  type="button"
                  data-locale-btn={opt.code}
                  className={locale === opt.code ? 'active' : ''}
                  onClick={() => onChangeLocale(opt.code)}
                  title={opt.nativeName}
                >
                  {opt.shortLabel}
                </button>
              ))}
            </div>

            {mode === 'projects' && (
              <>
                <button
                  type="button"
                  className="home-quiet-btn"
                  data-new-blank-btn="true"
                  onClick={() => handleChooseExample('blank')}
                  title="Start a clean Blank Studio canvas for AI sketch-to-pattern creation"
                >
                  + Blank Canvas
                </button>
                <button
                  type="button"
                  className="home-quiet-btn"
                  onClick={() => {
                    onChangeMode('onboarding');
                    setOnboardingStep(0);
                  }}
                  title={t.header.guideTooltip}
                >
                  ? {t.home.guideBtn}
                </button>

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
                    {t.home.importBtn}
                  </button>
                  {importMenuOpen && (
                    <div className="home-import-menu" role="menu">
                      <button
                        type="button"
                        role="menuitem"
                        className="home-menu-item"
                        onClick={() => {
                          setImportMenuOpen(false);
                          finishAndClose();
                          onImportProjectFile();
                        }}
                      >
                        <span>{t.home.openProjectFile}</span>
                        <span className="home-menu-hint">.lunarproj</span>
                      </button>
                      <button
                        type="button"
                        role="menuitem"
                        className="home-menu-item"
                        onClick={() => {
                          setImportMenuOpen(false);
                          finishAndClose();
                          onImportDxfFile();
                        }}
                      >
                        <span>{t.home.importPatternFile}</span>
                        <span className="home-menu-hint">.dxf</span>
                      </button>
                    </div>
                  )}
                </div>
              </>
            )}

            {mode === 'onboarding' ? (
              <button
                type="button"
                className="home-quiet-btn"
                onClick={finishAndClose}
                data-onboarding-skip="true"
              >
                {t.onboarding.skip}
              </button>
            ) : (
              <button
                type="button"
                className="home-icon-close"
                onClick={finishAndClose}
                aria-label={t.home.returnToCanvas}
                title={t.home.returnToCanvas}
              >
                ✕
              </button>
            )}
          </div>
        </div>

        {/* Body: Either Visual Onboarding Slides (Steps 1–3) OR B2 Split Showcase (Step 4 / Projects) */}
        {showingGuideSlides ? (
          <div className="onb-container">
            <div className="onb-body">
              <OnboardingSlides
                step={onboardingStep as 0 | 1 | 2}
                locale={locale}
                assistantConfigured={assistantConfigured}
              />
            </div>

            <div className="onb-footer">
              <div className="onb-footer-left">
                {onboardingStep > 0 && (
                  <button
                    type="button"
                    className="home-cta-secondary"
                    onClick={() =>
                      setOnboardingStep((s) => (s > 0 ? ((s - 1) as 0 | 1 | 2 | 3) : 0))
                    }
                  >
                    ← {t.onboarding.back}
                  </button>
                )}
              </div>

              <div className="onb-dots" role="tablist" aria-label="Onboarding steps">
                {([0, 1, 2, 3] as const).map((idx) => (
                  <button
                    key={idx}
                    type="button"
                    role="tab"
                    aria-selected={onboardingStep === idx}
                    aria-label={t.onboarding.stepLabel(idx + 1, 4)}
                    className={`onb-dot ${onboardingStep === idx ? 'active' : ''}`}
                    onClick={() => setOnboardingStep(idx)}
                  />
                ))}
              </div>

              <div className="onb-footer-right">
                <button
                  type="button"
                  className="home-cta-primary"
                  data-onboarding-next="true"
                  onClick={() =>
                    setOnboardingStep((s) => (s < 3 ? ((s + 1) as 0 | 1 | 2 | 3) : 3))
                  }
                >
                  {onboardingStep === 2
                    ? `${t.onboarding.chooseProjectCta} →`
                    : `${t.onboarding.next} →`}
                </button>
              </div>
            </div>
          </div>
        ) : (
          <div className="home-split-wrap">
            {mode === 'onboarding' && (
              <div className="onb-step4-strip">
                <button
                  type="button"
                  className="onb-back-link"
                  onClick={() => setOnboardingStep(2)}
                >
                  ← {t.onboarding.back}
                </button>
                <span className="onb-step4-title">{t.onboarding.step4Header}</span>
                <div className="onb-dots compact" aria-hidden="true">
                  {([0, 1, 2, 3] as const).map((idx) => (
                    <button
                      key={idx}
                      type="button"
                      className={`onb-dot ${onboardingStep === idx ? 'active' : ''}`}
                      onClick={() => setOnboardingStep(idx)}
                    />
                  ))}
                </div>
              </div>
            )}

            <div className="home-split-body">
              {/* Left Column: Minimalist Scannable Directory */}
              <aside className="home-nav-col" aria-label="Projects and starter examples">
                <div className="home-filter-strip" role="tablist" aria-label="Filter by category">
                  {(
                    [
                      ['all', t.filterAll],
                      ['apparel', t.domains.apparel],
                      ['pets', t.domains.pets],
                      ['leather', t.domains.leather],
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
                  {filteredGuests.length > 0 && (
                    <div className="home-nav-group">
                      <div className="home-nav-group-label">
                        <span>{t.home.myProjects}</span>
                        <span>{filteredGuests.length}</span>
                      </div>
                      {filteredGuests.map((proj) => {
                        const isSel = selected.kind === 'guest' && selected.id === proj.id;
                        const isLive = activeGuestProjectId === proj.id;
                        const ret = formatLocalizedRetention(
                          Math.max(proj.lastOpenedAt, proj.updatedAt),
                          guestIndex.autoClean120h,
                          Boolean(proj.pinned),
                          locale,
                          nowMs,
                        );
                        const thumb =
                          proj.thumbnailDataUrl ??
                          (proj.sourceTemplateId ? example3dPreviewUrl(proj.sourceTemplateId) : null) ??
                          proj.thumbnail2dDataUrl ??
                          null;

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
                            onDoubleClick={() => handleChooseGuestProject(proj.id)}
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
                                {proj.pinned ? (
                                  t.home.keptShort
                                ) : (
                                  <span className={ret.isUrgent ? 'urgent-text' : ''}>
                                    {ret.label}
                                  </span>
                                )}
                              </span>
                            </span>
                            {isLive && <span className="home-nav-open-dot" title={t.home.openBadge} />}
                          </button>
                        );
                      })}
                    </div>
                  )}

                  {filteredExamples.length > 0 && (
                    <div className="home-nav-group">
                      <div className="home-nav-group-label">
                        <span>{t.home.starterExamples}</span>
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
                            onDoubleClick={() => handleChooseExample(ex.id)}
                          >
                            <span className="home-nav-thumb">
                              <img src={example3dPreviewUrl(ex.id)} alt="" loading="lazy" />
                            </span>
                            <span className="home-nav-row-text">
                              <span className="home-nav-row-title">{ex.label}</span>
                              {categoryFilter === 'all' && (
                                <span className="home-nav-row-sub">{t.domains[ex.domain]}</span>
                              )}
                            </span>
                            {isLive && <span className="home-nav-open-dot" title={t.home.openBadge} />}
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
                  >
                    <span className="home-guest-status-left">
                      <span
                        className={`home-status-dot ${expiredNoticeCount > 0 ? 'notice' : ''}`}
                        aria-hidden="true"
                      />
                      <span>
                        {guestIndex.autoClean120h
                          ? t.home.guestAutoCleanLabel
                          : t.home.guestLocalLabel}
                      </span>
                    </span>
                    <span>▾</span>
                  </button>

                  {guestMenuOpen && (
                    <div
                      className="home-guest-popover"
                      role="dialog"
                      aria-label="Guest storage settings"
                    >
                      <p className="home-guest-pop-note">{t.home.guestPopoverNote}</p>
                      {expiredNoticeCount > 0 && (
                        <div className="home-guest-pop-notice">
                          {t.home.cleanedNotice(expiredNoticeCount)}
                        </div>
                      )}
                      <button
                        type="button"
                        className="home-guest-toggle-row"
                        onClick={onToggleAutoClean120h}
                      >
                        <span>{t.home.autoCleanToggle}</span>
                        <span className={`home-switch-pill ${guestIndex.autoClean120h ? 'on' : ''}`}>
                          {guestIndex.autoClean120h ? t.home.on : t.home.off}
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
                            ? t.home.confirmClearGuestData
                            : t.home.clearGuestData(guestIndex.projects.length)}
                        </button>
                      )}
                    </div>
                  )}
                </div>
              </aside>

              {/* Right Column: Large Editorial 3D + 2D Visual Showcase */}
              <section className="home-showcase-col" aria-label="Selected design preview">
                <div className={`home-visual-stage mode-${effectiveStageMode}`}>
                  <div className="home-stage-badges">
                    {(selectedGuest || selectedExample) && (
                      <span
                        className={`home-stage-pill domain-${
                          selectedGuest ? selectedGuest.domain : selectedExample!.domain
                        }`}
                      >
                        {t.domains[selectedGuest ? selectedGuest.domain : selectedExample!.domain]}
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
                        {templateModified ? t.home.openModifiedBadge : t.home.openBadge}
                      </span>
                    )}
                  </div>

                  {hero3dUrl && hero2dUrl && (
                    <div className="home-stage-switcher" role="group" aria-label="Preview view mode">
                      <button
                        type="button"
                        className={effectiveStageMode === '3d' ? 'active' : ''}
                        onClick={() => setStageMode('3d')}
                      >
                        {t.home.view3d}
                      </button>
                      <button
                        type="button"
                        className={effectiveStageMode === '2d' ? 'active' : ''}
                        onClick={() => setStageMode('2d')}
                      >
                        {t.home.view2dPattern}
                      </button>
                    </div>
                  )}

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
                    <div className="home-hero-placeholder">{t.home.previewPending}</div>
                  )}

                  {hero3dUrl && hero2dUrl && (
                    <button
                      type="button"
                      className={`home-stage-inset ${
                        effectiveStageMode === '3d' ? 'inset-2d' : 'inset-3d'
                      }`}
                      onClick={() => setStageMode((m) => (m === '3d' ? '2d' : '3d'))}
                    >
                      <img
                        src={effectiveStageMode === '3d' ? hero2dUrl : hero3dUrl}
                        alt={effectiveStageMode === '3d' ? '2D pattern inset' : '3D drape inset'}
                      />
                      <span className="home-inset-label">
                        {effectiveStageMode === '3d' ? t.home.inset2d : t.home.inset3d}
                      </span>
                    </button>
                  )}
                </div>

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
                          title={selectedGuest.pinned ? t.home.unpinTitle : t.home.pinTitle}
                          aria-label={selectedGuest.pinned ? t.home.unpinTitle : t.home.pinTitle}
                          onClick={() => onTogglePinGuestProject(selectedGuest.id)}
                        >
                          ★
                        </button>
                        <button
                          type="button"
                          className="home-mini-icon-btn"
                          title={t.home.renameTitle}
                          aria-label={t.home.renameTitle}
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
                          title={t.home.duplicateTitle}
                          aria-label={t.home.duplicateTitle}
                          onClick={() => onDuplicateGuestProject(selectedGuest.id)}
                        >
                          ⧉
                        </button>
                        <button
                          type="button"
                          className="home-mini-icon-btn danger"
                          title={t.home.deleteTitle}
                          aria-label={t.home.deleteTitle}
                          onClick={() => onDeleteGuestProject(selectedGuest.id)}
                        >
                          ✕
                        </button>
                      </div>
                    </div>

                    <p className="home-editorial-desc">
                      {t.home.guestCopySubtitle(
                        baseTemplateForGuest?.label ?? null,
                        formatLocalizedRelativeTime(selectedGuest.updatedAt, locale, nowMs),
                      )}
                    </p>

                    <div className="home-editorial-actions">
                      <div className="home-editorial-btn-group">
                        <button
                          type="button"
                          className="home-cta-primary"
                          onClick={() => handleChooseGuestProject(selectedGuest.id)}
                        >
                          {isSelectedCurrentlyOpen ? t.home.continueProject : t.home.openProject}
                        </button>
                        <button
                          type="button"
                          className="home-cta-secondary"
                          onClick={() => onExportGuestProject(selectedGuest.id)}
                        >
                          {t.home.exportBundle}
                        </button>
                      </div>
                      <span className="home-kbd-hint">
                        <kbd>↑</kbd> <kbd>↓</kbd> {t.home.browseHint} · <kbd>Esc</kbd>{' '}
                        {t.home.canvasHint}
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
                            onClick={() => handleChooseExample(selectedExample.id)}
                          >
                            {t.home.openTemplate}
                          </button>
                          <button
                            type="button"
                            className="home-cta-secondary"
                            onClick={() => handleChooseCopyFromExample(selectedExample.id)}
                          >
                            {t.home.startMyCopy}
                          </button>
                          {isSelectedCurrentlyOpen && templateModified && (
                            <button
                              type="button"
                              className="home-cta-ghost"
                              onClick={() => {
                                if (mode === 'onboarding') onCompleteOnboarding();
                                onSaveCurrentToGuest();
                              }}
                            >
                              {t.home.saveCurrentEdits}
                            </button>
                          )}
                        </div>
                        <span className="home-kbd-hint">
                          <kbd>↑</kbd> <kbd>↓</kbd> {t.home.browseHint} · <kbd>Esc</kbd>{' '}
                          {t.home.canvasHint}
                        </span>
                      </div>
                    </div>
                  )
                )}
              </section>
            </div>
          </div>
        )}
      </div>
    </div>
  );
}
