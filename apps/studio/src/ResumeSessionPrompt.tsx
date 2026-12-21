import {
  formatLocalizedRelativeTime,
  formatLocalizedRetention,
  STUDIO_STRINGS,
  type StudioLocale,
} from './i18n.ts';
import type { GuestProjectSummary } from './workspace-projects.ts';

interface ResumeSessionPromptProps {
  project: GuestProjectSummary | null;
  autoClean120h: boolean;
  locale: StudioLocale;
  onContinue: (projectId: string) => void;
  onStartFresh: () => void;
  onBrowseAll: () => void;
}

/**
 * Calm, non-blocking returning-user floating prompt:
 * Shown ONLY when a returning user (who already finished onboarding) reloads the Studio
 * and has a saved local Guest project, asking whether to continue their work or stay fresh.
 */
export function ResumeSessionPrompt({
  project,
  autoClean120h,
  locale,
  onContinue,
  onStartFresh,
  onBrowseAll,
}: ResumeSessionPromptProps) {
  if (!project) return null;

  const t = STUDIO_STRINGS[locale];
  const nowMs = Date.now();
  const rel = formatLocalizedRelativeTime(project.updatedAt, locale, nowMs);
  const ret = formatLocalizedRetention(
    Math.max(project.lastOpenedAt, project.updatedAt),
    autoClean120h,
    Boolean(project.pinned),
    locale,
    nowMs,
  );
  const thumb =
    project.thumbnailDataUrl ??
    (project.sourceTemplateId ? `./previews/${project.sourceTemplateId}-3d.webp` : null);

  return (
    <aside
      className="resume-prompt-card"
      role="region"
      aria-label={t.resume.eyebrow}
      data-resume-prompt="true"
    >
      <div className="resume-prompt-thumb">
        {thumb ? (
          <img src={thumb} alt={project.name} />
        ) : (
          <span className="home-nav-thumb-fallback">L</span>
        )}
      </div>

      <div className="resume-prompt-body">
        <div className="resume-prompt-top">
          <span className="resume-prompt-eyebrow">{t.resume.eyebrow}</span>
          <button
            type="button"
            className="resume-prompt-close"
            onClick={onStartFresh}
            aria-label={t.resume.dismissLabel}
            title={t.resume.dismissLabel}
          >
            ✕
          </button>
        </div>

        <div className="resume-prompt-title">{t.resume.prompt(project.name)}</div>
        <div className="resume-prompt-meta">{t.resume.meta(rel, ret.label)}</div>

        <div className="resume-prompt-actions">
          <button
            type="button"
            className="resume-btn-primary"
            onClick={() => onContinue(project.id)}
          >
            {t.resume.continueBtn}
          </button>
          <button type="button" className="resume-btn-quiet" onClick={onStartFresh}>
            {t.resume.startFreshBtn}
          </button>
          <button type="button" className="resume-btn-link" onClick={onBrowseAll}>
            {t.resume.browseAllBtn}
          </button>
        </div>
      </div>
    </aside>
  );
}
