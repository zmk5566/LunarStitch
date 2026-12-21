import { STUDIO_STRINGS, type StudioLocale } from './i18n.ts';

interface OnboardingSlidesProps {
  step: 0 | 1 | 2;
  locale: StudioLocale;
  assistantConfigured?: boolean | null;
}

/**
 * Bespoke architectural vector diagrams + real 3D/2D studio visuals for the
 * 3-step first-time interactive onboarding guide (before Step 4 B2 Project Picker).
 */
export function OnboardingSlides({ step, locale, assistantConfigured }: OnboardingSlidesProps) {
  const ob = STUDIO_STRINGS[locale].onboarding;

  if (step === 0) {
    const s = ob.slide1;
    return (
      <div className="onb-slide onb-slide-welcome" key="slide-0">
        <div className="onb-head">
          <span className="onb-eyebrow">{s.eyebrow}</span>
          <h2 className="onb-title">{s.title}</h2>
          <p className="onb-desc">{s.desc}</p>
        </div>

        <div className="onb-hero-diagram">
          {/* Left: Authoritative 2D Drafting Sheet */}
          <div className="onb-welcome-paper">
            <img src="./previews/short-sleeve-top-2d.svg" alt="2D pattern blueprint" />
            <span className="onb-diagram-tag dark">{s.caption2d}</span>
          </div>

          {/* Center: Live Bidirectional Vector Sync Arc */}
          <div className="onb-sync-connector" aria-hidden="true">
            <svg viewBox="0 0 110 120" className="onb-sync-svg">
              <defs>
                <linearGradient id="onbGoldGrad" x1="0" y1="0" x2="1" y2="0">
                  <stop offset="0%" stopColor="#d8a463" stopOpacity="0.25" />
                  <stop offset="50%" stopColor="#e9bf82" stopOpacity="0.95" />
                  <stop offset="100%" stopColor="#d8a463" stopOpacity="0.25" />
                </linearGradient>
              </defs>
              <path
                d="M 10 44 Q 55 20 98 44"
                fill="none"
                stroke="url(#onbGoldGrad)"
                strokeWidth="2.2"
                strokeDasharray="5 4"
              />
              <polygon points="94,38 103,44 93,48" fill="#e9bf82" />
              <path
                d="M 100 76 Q 55 100 12 76"
                fill="none"
                stroke="url(#onbGoldGrad)"
                strokeWidth="2.2"
                strokeDasharray="5 4"
              />
              <polygon points="16,72 7,76 17,82" fill="#e9bf82" />
              <circle cx="55" cy="60" r="19" fill="#181c26" stroke="#d8a463" strokeWidth="1.4" />
              <text
                x="55"
                y="63.5"
                textAnchor="middle"
                fill="#f4d19c"
                fontSize="10.5"
                fontWeight="700"
                fontFamily="ui-monospace, Menlo, monospace"
              >
                2D⇄3D
              </text>
            </svg>
          </div>

          {/* Right: Real 3D Studio Trio (Apparel · Pets · Leathercraft) */}
          <div className="onb-welcome-trio">
            <div className="onb-trio-main">
              <img src="./previews/short-sleeve-top-3d.webp" alt="3D tailored apparel render" />
            </div>
            <div className="onb-trio-side">
              <div className="onb-trio-sub">
                <img src="./previews/shiba-dog-coat-3d.webp" alt="3D canine field coat render" />
              </div>
              <div className="onb-trio-sub">
                <img src="./previews/mini-3d.webp" alt="3D structured leather satchel render" />
              </div>
            </div>
            <span className="onb-diagram-tag light">{s.caption3d}</span>
          </div>
        </div>

        <div className="onb-chips">
          <span className="onb-chip">
            <span className="onb-chip-dot" />
            {s.chipPattern}
          </span>
          <span className="onb-chip">
            <span className="onb-chip-dot" />
            {s.chipSync}
          </span>
          <span className="onb-chip">
            <span className="onb-chip-dot" />
            {s.chipCraft}
          </span>
        </div>
      </div>
    );
  }

  if (step === 1) {
    const s = ob.slide2;
    return (
      <div className="onb-slide" key="slide-1">
        <div className="onb-head">
          <span className="onb-eyebrow">{s.eyebrow}</span>
          <h2 className="onb-title">{s.title}</h2>
          <p className="onb-desc">{s.desc}</p>
        </div>

        <div className="onb-cards-3">
          {/* Card 1: Unified 2D Draft Sheet Schematic */}
          <div className="onb-feature-card">
            <div className="onb-schematic paper">
              <svg viewBox="0 0 260 156" className="onb-svg">
                <defs>
                  <pattern id="onbDraftGrid" width="16" height="16" patternUnits="userSpaceOnUse">
                    <path d="M 16 0 L 0 0 0 16" fill="none" stroke="#ded4c3" strokeWidth="0.8" />
                  </pattern>
                </defs>
                <rect width="260" height="156" fill="#f8f4ec" />
                <rect width="260" height="156" fill="url(#onbDraftGrid)" />
                {/* Sibling back panel silhouette */}
                <path
                  d="M 166 36 Q 186 44 206 36 L 222 44 Q 214 68 224 84 L 218 128 L 154 128 L 148 84 Q 158 68 150 44 Z"
                  fill="#efe7d8"
                  stroke="#94a3b8"
                  strokeWidth="1.2"
                  strokeDasharray="3 2"
                />
                {/* Active front bodice piece with live Bézier curve & dart */}
                <path
                  d="M 48 34 Q 76 58 104 34 L 122 44 Q 112 72 126 88 L 118 130 L 34 130 L 26 88 Q 40 72 30 44 Z"
                  fill="#f3eadb"
                  stroke="#1e2430"
                  strokeWidth="1.8"
                />
                {/* Waist dart */}
                <path
                  d="M 66 130 L 76 86 L 86 130"
                  fill="none"
                  stroke="#b45309"
                  strokeWidth="1.4"
                  strokeDasharray="4 2"
                />
                <polygon points="76,81 81,86 76,91 71,86" fill="#b45309" />
                {/* Bézier handle on neckline */}
                <line x1="48" y1="34" x2="64" y2="58" stroke="#0284c7" strokeWidth="1.3" />
                <line x1="104" y1="34" x2="88" y2="58" stroke="#0284c7" strokeWidth="1.3" />
                <circle cx="64" cy="58" r="3.8" fill="#ffffff" stroke="#0284c7" strokeWidth="1.6" />
                <circle cx="88" cy="58" r="3.8" fill="#ffffff" stroke="#0284c7" strokeWidth="1.6" />
                {/* Anchor square nodes */}
                <rect x="44" y="30" width="8" height="8" rx="1.5" fill="#ffffff" stroke="#c2591b" strokeWidth="1.6" />
                <rect x="100" y="30" width="8" height="8" rx="1.5" fill="#ffffff" stroke="#c2591b" strokeWidth="1.6" />
                <rect x="122" y="84" width="8" height="8" rx="1.5" fill="#d8a463" stroke="#1e2430" strokeWidth="1.4" />
                {/* Walk Seam highlight */}
                <path d="M 126 88 L 118 130" stroke="#059669" strokeWidth="3" strokeLinecap="round" />
                <path d="M 148 84 L 154 128" stroke="#059669" strokeWidth="3" strokeLinecap="round" />
              </svg>
              <span className="onb-schematic-badge emerald">{s.card1Badge}</span>
            </div>
            <h3>{s.card1Title}</h3>
            <p>{s.card1Desc}</p>
          </div>

          {/* Card 2: Live 3D Fit Map, Clasp & Ornament Pin Schematic */}
          <div className="onb-feature-card">
            <div className="onb-schematic dark">
              <svg viewBox="0 0 260 156" className="onb-svg">
                <defs>
                  <linearGradient id="fitHeat" x1="0" y1="0" x2="1" y2="1">
                    <stop offset="0%" stopColor="#38bdf8" stopOpacity="0.82" />
                    <stop offset="52%" stopColor="#34d399" stopOpacity="0.88" />
                    <stop offset="82%" stopColor="#fbbf24" stopOpacity="0.92" />
                    <stop offset="100%" stopColor="#f87171" stopOpacity="0.95" />
                  </linearGradient>
                </defs>
                {/* Floor perspective grid */}
                <ellipse cx="118" cy="138" rx="76" ry="12" fill="rgba(148,163,184,0.08)" stroke="rgba(148,163,184,0.18)" />
                {/* Sculpted garment torso with Fit Map sheen */}
                <path
                  d="M 96 26 Q 118 38 140 26 L 160 36 L 152 66 L 154 126 Q 118 134 82 126 L 84 66 L 76 36 Z"
                  fill="url(#fitHeat)"
                  fillOpacity="0.34"
                  stroke="#93c5fd"
                  strokeWidth="1.5"
                />
                {/* Drape grab pull wave */}
                <path
                  d="M 154 96 Q 174 96 184 84"
                  fill="none"
                  stroke="#f4d19c"
                  strokeWidth="1.8"
                  strokeDasharray="3 3"
                />
                <circle cx="154" cy="96" r="4" fill="#f4d19c" />
                <polygon points="180,80 189,80 186,89" fill="#f4d19c" />
                {/* Interactive brass clasp toggle */}
                <rect x="108" y="64" width="20" height="11" rx="3" fill="#2b2114" stroke="#d8a463" strokeWidth="1.4" />
                <line x1="118" y1="65" x2="118" y2="74" stroke="#f4d19c" strokeWidth="1.5" />
                {/* Pinned 3D STL Ornament medallion */}
                <circle cx="136" cy="49" r="9" fill="#d8a463" fillOpacity="0.25" stroke="#f4d19c" strokeWidth="1.5" />
                <circle cx="136" cy="49" r="3.5" fill="#f4d19c" />
                {/* Strain legend bar */}
                <rect x="206" y="30" width="8" height="84" rx="4" fill="url(#fitHeat)" />
                <text x="220" y="37" fill="#fca5a5" fontSize="8" fontFamily="ui-monospace, Menlo, monospace">
                  Tight
                </text>
                <text x="220" y="112" fill="#93c5fd" fontSize="8" fontFamily="ui-monospace, Menlo, monospace">
                  Ease
                </text>
              </svg>
              <span className="onb-schematic-badge gold">{s.card2Badge}</span>
            </div>
            <h3>{s.card2Title}</h3>
            <p>{s.card2Desc}</p>
          </div>

          {/* Card 3: Independent Body Form & True-Scale 2D Pattern */}
          <div className="onb-feature-card">
            <div className="onb-schematic dark">
              <svg viewBox="0 0 260 156" className="onb-svg">
                {/* Outer L silhouette */}
                <path
                  d="M 88 26 L 116 26 L 132 42 L 122 80 L 130 128 L 74 128 L 82 80 L 72 42 Z"
                  fill="rgba(216,164,99,0.08)"
                  stroke="#d8a463"
                  strokeWidth="1.2"
                  strokeDasharray="4 3"
                />
                {/* Inner S/M Stockman silhouette */}
                <path
                  d="M 92 26 L 112 26 L 123 42 L 115 80 L 120 128 L 84 128 L 89 80 L 81 42 Z"
                  fill="rgba(232,223,205,0.18)"
                  stroke="#e8dfcd"
                  strokeWidth="1.6"
                />
                {/* Finial */}
                <circle cx="102" cy="18" r="5" fill="#b47b3d" />
                {/* S -> XL resize arrows */}
                <line x1="138" y1="74" x2="154" y2="74" stroke="#f4d19c" strokeWidth="1.6" />
                <polygon points="151,70 158,74 151,78" fill="#f4d19c" />
                <text x="142" y="65" fill="#f4d19c" fontSize="8.5" fontFamily="ui-monospace, Menlo, monospace">
                  S→XL
                </text>
                {/* Locked 2D pattern caliper */}
                <rect
                  x="174"
                  y="40"
                  width="64"
                  height="78"
                  rx="6"
                  fill="#f8f4ec"
                  stroke="rgba(255,255,255,0.22)"
                />
                <path
                  d="M 190 54 Q 206 64 222 54 L 226 104 L 186 104 Z"
                  fill="#efe5d4"
                  stroke="#1e2430"
                  strokeWidth="1.4"
                />
                <line x1="186" y1="112" x2="226" y2="112" stroke="#059669" strokeWidth="1.6" />
                <text
                  x="206"
                  y="124"
                  textAnchor="middle"
                  fill="#6ee7b7"
                  fontSize="8.5"
                  fontFamily="ui-monospace, Menlo, monospace"
                >
                  100% mm
                </text>
              </svg>
              <span className="onb-schematic-badge sky">{s.card3Badge}</span>
            </div>
            <h3>{s.card3Title}</h3>
            <p>{s.card3Desc}</p>
          </div>
        </div>
      </div>
    );
  }

  // Step 2 (Slide 3): AI Co-Designer, Guest Workspace & 1:1 Fabrication Export
  const s = ob.slide3;
  return (
    <div className="onb-slide" key="slide-2">
      <div className="onb-head">
        <div className="onb-head-row">
          <span className="onb-eyebrow">{s.eyebrow}</span>
          {assistantConfigured === true && (
            <span className="onb-api-ready-pill">● {s.apiReadyBadge}</span>
          )}
        </div>
        <h2 className="onb-title">{s.title}</h2>
        <p className="onb-desc">{s.desc}</p>
      </div>

      <div className="onb-cards-3">
        {/* Card 1: AI Co-Designer + Safe Undo Timeline */}
        <div className="onb-feature-card">
          <div className="onb-schematic dark">
            <svg viewBox="0 0 260 156" className="onb-svg">
              {/* User prompt bubble */}
              <rect x="20" y="20" width="144" height="32" rx="8" fill="#232938" stroke="rgba(216,164,99,0.4)" />
              <circle cx="34" cy="36" r="6" fill="rgba(216,164,99,0.28)" stroke="#d8a463" strokeWidth="1.2" />
              <line x1="47" y1="32" x2="144" y2="32" stroke="#cbd5e1" strokeWidth="2" strokeLinecap="round" />
              <line x1="47" y1="41" x2="114" y2="41" stroke="#64748b" strokeWidth="2" strokeLinecap="round" />
              {/* Guarded AI proposal card */}
              <rect x="78" y="64" width="162" height="40" rx="8" fill="rgba(52,211,153,0.09)" stroke="rgba(52,211,153,0.42)" />
              <text x="90" y="80" fill="#6ee7b7" fontSize="9" fontWeight="600" fontFamily="ui-monospace, Menlo, monospace">
                +14mm ease · linen
              </text>
              <rect x="90" y="87" width="44" height="11" rx="4" fill="#34d399" />
              <text x="112" y="95" textAnchor="middle" fill="#0d1512" fontSize="7.5" fontWeight="700">
                Apply
              </text>
              {/* Undo timeline rail */}
              <line x1="34" y1="128" x2="226" y2="128" stroke="#334155" strokeWidth="2" />
              <circle cx="48" cy="128" r="4.5" fill="#64748b" />
              <circle cx="116" cy="128" r="4.5" fill="#94a3b8" />
              <circle cx="188" cy="128" r="6" fill="#d8a463" stroke="#181b21" strokeWidth="2" />
            </svg>
            <span className="onb-schematic-badge gold">{s.card1Badge}</span>
          </div>
          <h3>{s.card1Title}</h3>
          <p>{s.card1Desc}</p>
        </div>

        {/* Card 2: Read-Only Templates vs Guest Local Copies */}
        <div className="onb-feature-card">
          <div className="onb-schematic dark">
            <svg viewBox="0 0 260 156" className="onb-svg">
              {/* Read-only template card */}
              <rect x="20" y="34" width="84" height="86" rx="9" fill="#1e2431" stroke="#475569" strokeWidth="1.4" />
              <text x="62" y="54" textAnchor="middle" fill="#94a3b8" fontSize="8.5" fontWeight="600">
                TEMPLATE
              </text>
              <rect x="48" y="68" width="28" height="22" rx="4" fill="none" stroke="#94a3b8" strokeWidth="1.5" />
              <path d="M 55 68 V 62 A 7 7 0 0 1 69 62 V 68" fill="none" stroke="#94a3b8" strokeWidth="1.5" />
              {/* Copy arrow */}
              <line x1="112" y1="77" x2="140" y2="77" stroke="#d8a463" strokeWidth="2" />
              <polygon points="138,72 147,77 138,82" fill="#d8a463" />
              {/* Editable Guest card */}
              <rect
                x="154"
                y="34"
                width="86"
                height="86"
                rx="9"
                fill="rgba(52,211,153,0.08)"
                stroke="rgba(52,211,153,0.48)"
                strokeWidth="1.5"
              />
              <text x="197" y="54" textAnchor="middle" fill="#6ee7b7" fontSize="8.5" fontWeight="650">
                MY COPY
              </text>
              <circle cx="179" cy="80" r="11" fill="none" stroke="#d8a463" strokeWidth="1.6" strokeDasharray="48 16" />
              <text x="179" y="83" textAnchor="middle" fill="#f4d19c" fontSize="7" fontFamily="ui-monospace, Menlo, monospace">
                120h
              </text>
              <text x="214" y="84" textAnchor="middle" fill="#f4d19c" fontSize="14">
                ★
              </text>
              <text x="197" y="109" textAnchor="middle" fill="#94a3b8" fontSize="8" fontFamily="ui-monospace, Menlo, monospace">
                .lunarproj
              </text>
            </svg>
            <span className="onb-schematic-badge emerald">{s.card2Badge}</span>
          </div>
          <h3>{s.card2Title}</h3>
          <p>{s.card2Desc}</p>
        </div>

        {/* Card 3: 1:1 Fabrication Export (A4/A0 Tiled PDF + 50mm Square + SVG/DXF) */}
        <div className="onb-feature-card">
          <div className="onb-schematic paper">
            <svg viewBox="0 0 260 156" className="onb-svg">
              <rect width="260" height="156" fill="#f8f4ec" />
              {/* Tiled A4 grid */}
              <rect x="24" y="18" width="96" height="58" fill="#ffffff" stroke="#cbd5e1" strokeWidth="1" strokeDasharray="3 2" />
              <rect x="120" y="18" width="96" height="58" fill="#ffffff" stroke="#cbd5e1" strokeWidth="1" strokeDasharray="3 2" />
              <rect x="24" y="76" width="96" height="58" fill="#ffffff" stroke="#cbd5e1" strokeWidth="1" strokeDasharray="3 2" />
              <rect x="120" y="76" width="96" height="58" fill="#ffffff" stroke="#cbd5e1" strokeWidth="1" strokeDasharray="3 2" />
              {/* Registration crosshairs */}
              <path d="M 114 76 H 126 M 120 70 V 82" stroke="#b45309" strokeWidth="1.2" />
              {/* Pattern vector spanning across tiled sheets */}
              <path
                d="M 52 34 Q 88 52 124 34 L 146 46 Q 134 72 150 92 L 140 124 L 46 124 L 38 90 Q 52 72 42 46 Z"
                fill="rgba(216,164,99,0.16)"
                stroke="#1e2430"
                strokeWidth="1.6"
              />
              {/* 50mm Calibration Square */}
              <rect x="172" y="88" width="32" height="32" fill="none" stroke="#1e2430" strokeWidth="1.5" />
              <text x="188" y="107" textAnchor="middle" fill="#1e2430" fontSize="8" fontWeight="700" fontFamily="ui-monospace, Menlo, monospace">
                50mm
              </text>
              <text x="188" y="129" textAnchor="middle" fill="#64748b" fontSize="7" fontFamily="ui-monospace, Menlo, monospace">
                1:1 SCALE
              </text>
            </svg>
            <span className="onb-schematic-badge sky">{s.card3Badge}</span>
          </div>
          <h3>{s.card3Title}</h3>
          <p>{s.card3Desc}</p>
        </div>
      </div>

      {assistantConfigured !== true && (
        <div className="onb-api-hint-bar" data-onb-api-hint="true">
          <span className="onb-api-hint-title">✦ {s.apiSetupTitle}</span>
          <span className="onb-api-hint-body">{s.apiSetupBody}</span>
        </div>
      )}
    </div>
  );
}
