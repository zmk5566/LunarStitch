import type { GuestProjectDomain } from './workspace-projects.ts';

export type StudioLocale = 'en' | 'zh' | 'ko' | 'ms';

export const STUDIO_LOCALE_STORAGE_KEY = 'lunarstitch.studio.locale.v1';
export const STUDIO_ONBOARDED_STORAGE_KEY = 'lunarstitch.studio.onboarded.v1';
export const STUDIO_LAST_GUEST_STORAGE_KEY = 'lunarstitch.studio.lastGuestId.v1';

export interface LocaleOption {
  code: StudioLocale;
  shortLabel: string;
  nativeName: string;
}

export const LOCALE_OPTIONS: LocaleOption[] = [
  { code: 'en', shortLabel: 'EN', nativeName: 'English' },
  { code: 'zh', shortLabel: '中文', nativeName: '简体中文' },
  { code: 'ko', shortLabel: '한국어', nativeName: '한국어' },
  { code: 'ms', shortLabel: 'BM', nativeName: 'Bahasa Melayu' },
];

export interface StudioStrings {
  localeName: string;
  domains: Record<GuestProjectDomain, string>;
  filterAll: string;
  header: {
    homeTooltip: string;
    guideTooltip: string;
    guideLabel: string;
    languageTooltip: string;
    history: string;
    viewSplit: string;
    view3d: string;
    view2d: string;
    viewDraft: string;
    viewProject: string;
    templatePill: string;
    modifiedPill: string;
    guestSavedPill: string;
    saveCopy: string;
    reset: string;
    exportBtn: string;
    techBtn: string;
    coDesignerBtn: string;
    myProjectsGroup: string;
    exportA4: string;
    exportA0: string;
    exportSvg: string;
    exportDxf: string;
    exportSaveBundle: string;
    exportOpenBundle: string;
    exportImportDxf: string;
    exportResetTemplate: string;
  };
  mobile: {
    tabOverview: string;
    tab3d: string;
    tab2d: string;
    tabDesign: string;
    tabAi: string;
    moreLabel: string;
    expandSheet: string;
    halfSheet: string;
    closeSheet: string;
    languageSection: string;
    exportSection: string;
    toolsSection: string;
  };
  tabs: {
    material: string;
    body: string;
    details: string;
    drape: string;
    fitMap: string;
    live: string;
    settle: string;
    runDrape: string;
    pauseDrape: string;
  };
  home: {
    studioTag: string;
    importBtn: string;
    openProjectFile: string;
    importPatternFile: string;
    guideBtn: string;
    returnToCanvas: string;
    myProjects: string;
    starterExamples: string;
    guestAutoCleanLabel: string;
    guestLocalLabel: string;
    guestPopoverNote: string;
    autoCleanToggle: string;
    on: string;
    off: string;
    clearGuestData: (count: number) => string;
    confirmClearGuestData: string;
    cleanedNotice: (count: number) => string;
    view3d: string;
    view2dPattern: string;
    inset2d: string;
    inset3d: string;
    openTemplate: string;
    startMyCopy: string;
    saveCurrentEdits: string;
    openProject: string;
    continueProject: string;
    exportBundle: string;
    openBadge: string;
    openModifiedBadge: string;
    keptLocally: string;
    localBrowser: string;
    keptShort: string;
    guestCopySubtitle: (templateLabel: string | null, relTime: string) => string;
    browseHint: string;
    canvasHint: string;
    pinTitle: string;
    unpinTitle: string;
    renameTitle: string;
    duplicateTitle: string;
    deleteTitle: string;
    previewPending: string;
  };
  onboarding: {
    skip: string;
    back: string;
    next: string;
    chooseProjectCta: string;
    stepLabel: (step: number, total: number) => string;
    slide1: {
      eyebrow: string;
      title: string;
      desc: string;
      chipPattern: string;
      chipSync: string;
      chipCraft: string;
      caption2d: string;
      caption3d: string;
      captionDomains: string;
    };
    slide2: {
      eyebrow: string;
      title: string;
      desc: string;
      card1Title: string;
      card1Desc: string;
      card1Badge: string;
      card2Title: string;
      card2Desc: string;
      card2Badge: string;
      card3Title: string;
      card3Desc: string;
      card3Badge: string;
    };
    slide3: {
      eyebrow: string;
      title: string;
      desc: string;
      card1Title: string;
      card1Desc: string;
      card1Badge: string;
      card2Title: string;
      card2Desc: string;
      card2Badge: string;
      card3Title: string;
      card3Desc: string;
      card3Badge: string;
      apiReadyBadge: string;
      apiSetupTitle: string;
      apiSetupBody: string;
    };
    step4Header: string;
  };
  resume: {
    eyebrow: string;
    prompt: (projectName: string) => string;
    meta: (relTime: string, retentionLabel: string) => string;
    continueBtn: string;
    startFreshBtn: string;
    browseAllBtn: string;
    dismissLabel: string;
  };
  time: {
    justNow: string;
    minsAgo: (m: number) => string;
    hoursAgo: (h: number) => string;
    daysAgo: (d: number) => string;
    under1hLeft: string;
    hoursLeftExport: (h: number) => string;
    daysHoursLeft: (d: number, h: number) => string;
    daysLeft: (d: number) => string;
  };
  projector: {
    badge: string;
    calibrateMat: string;
    projectNest: string;
    flatMat: string;
    calibratedWarp: string;
    openPopout: string;
    popoutConnected: string;
    fullscreen: string;
    exitFullscreen: string;
    done: string;
    calibrateHint: string;
    resetCorners: string;
    finishCalibrate: string;
    themeDark: string;
    themeLight: string;
    themeBlueprint: string;
    lineWidth: string;
    rulerGrid: string;
    seamMatch: string;
    grainLock: string;
    markScar: string;
    autoNest: string;
    layersBtn: string;
    flipH: string;
    flipV: string;
    hidePiece: string;
    scarSelected: string;
    scarRadius: string;
    removeScar: string;
    scarPlaceHint: string;
    nestHint: string;
  };
}

export const STUDIO_STRINGS: Record<StudioLocale, StudioStrings> = {
  en: {
    localeName: 'English',
    domains: { apparel: 'Apparel', pets: 'Pets', leather: 'Leather' },
    filterAll: 'All',
    header: {
      homeTooltip: 'Open Projects & Starter Examples',
      guideTooltip: 'Replay interactive Studio guide',
      guideLabel: 'Guide',
      languageTooltip: 'Switch studio language',
      history: 'History',
      viewSplit: '3D + 2D',
      view3d: '3D',
      view2d: '2D',
      viewDraft: 'Draft',
      viewProject: 'Project',
      templatePill: 'Template',
      modifiedPill: 'Modified',
      guestSavedPill: 'Guest · Saved',
      saveCopy: 'Save Copy',
      reset: 'Reset',
      exportBtn: 'Export ▾',
      techBtn: 'Tech',
      coDesignerBtn: 'Co-Designer',
      myProjectsGroup: 'My Projects',
      exportA4: 'Print 1:1 Pattern (A4 PDF)',
      exportA0: 'Plotter 1:1 Pattern (A0 PDF)',
      exportSvg: 'Vector Pattern (SVG)',
      exportDxf: 'CAD Pattern (DXF)',
      exportSaveBundle: 'Save Project (.lunarproj)',
      exportOpenBundle: 'Open Project (.lunarproj)…',
      exportImportDxf: 'Import DXF Pattern…',
      exportResetTemplate: 'Reset Template Edits',
    },
    mobile: {
      tabOverview: '3D+2D',
      tab3d: '3D',
      tab2d: '2D',
      tabDesign: 'Design',
      tabAi: 'AI',
      moreLabel: 'More actions',
      expandSheet: 'Full',
      halfSheet: 'Half',
      closeSheet: 'Close',
      languageSection: 'Language',
      exportSection: 'Export & Files',
      toolsSection: 'Tools',
    },
    tabs: {
      material: 'Material',
      body: 'Body',
      details: 'Details',
      drape: 'Drape',
      fitMap: 'Fit Map',
      live: 'Live',
      settle: 'Settle',
      runDrape: 'Drape',
      pauseDrape: 'Pause',
    },
    home: {
      studioTag: 'Studio',
      importBtn: 'Import ▾',
      openProjectFile: 'Open Project…',
      importPatternFile: 'Import Pattern…',
      guideBtn: 'Guide',
      returnToCanvas: 'Return to Studio canvas (Esc)',
      myProjects: 'My Projects',
      starterExamples: 'Starter Examples',
      guestAutoCleanLabel: 'Guest · 120h auto-clean',
      guestLocalLabel: 'Guest · Local browser',
      guestPopoverNote:
        'No sign-in required. Official templates stay read-only; saved copies live in this browser.',
      autoCleanToggle: 'Auto-clean after 120h',
      on: 'ON',
      off: 'OFF',
      clearGuestData: (n) => `Clear Guest Data (${n})`,
      confirmClearGuestData: 'Click again to delete all copies',
      cleanedNotice: (n) =>
        `Cleaned up ${n} inactive Guest ${n === 1 ? 'project' : 'projects'} older than 120h.`,
      view3d: '3D',
      view2dPattern: '2D Pattern',
      inset2d: '2D Pattern',
      inset3d: '3D Studio',
      openTemplate: 'Open Template',
      startMyCopy: 'Start My Copy',
      saveCurrentEdits: 'Save Current Edits',
      openProject: 'Open Project',
      continueProject: 'Continue Project',
      exportBundle: 'Export .lunarproj',
      openBadge: 'Open',
      openModifiedBadge: 'Open · Modified',
      keptLocally: 'Kept locally',
      localBrowser: 'Local browser',
      keptShort: '★ Kept',
      guestCopySubtitle: (tpl, rel) =>
        `Local Guest copy${tpl ? ` based on ${tpl}` : ''} · Edited ${rel}.`,
      browseHint: 'browse',
      canvasHint: 'canvas',
      pinTitle: 'Keep locally (exempt from 120h auto-clean)',
      unpinTitle: 'Unpin (allow 120h auto-clean)',
      renameTitle: 'Rename project',
      duplicateTitle: 'Duplicate project',
      deleteTitle: 'Delete project',
      previewPending: '3D preview updates on first save',
    },
    onboarding: {
      skip: 'Skip',
      back: 'Back',
      next: 'Next',
      chooseProjectCta: 'Choose a Project',
      stepLabel: (s, t) => `Step ${s} of ${t}`,
      slide1: {
        eyebrow: 'Welcome to LunarStitch',
        title: 'One Living Pattern. Real 3D Craft.',
        desc: 'Draft flat architectural patterns and inspect live 3D drape, hardware, and 1:1 printable sewing layouts from a single source of truth.',
        chipPattern: '2D Millimeter Draft',
        chipSync: 'Live Physics Sync',
        chipCraft: '1:1 Fabrication Ready',
        caption2d: 'Authoritative 2D Pattern',
        caption3d: 'Apparel · Pets · Leathercraft',
        captionDomains: 'Real cloth, stitch & hardware geometry',
      },
      slide2: {
        eyebrow: 'Core Interactions',
        title: 'Sculpt Patterns, Test Fit & Toggle Real Craft',
        desc: 'Three tactile workflows bridge pattern drafting and physical prototyping right inside your browser.',
        card1Title: 'Unified 2D Draft Sheet',
        card1Desc: 'All pieces sit on one millimeter table. Drag nodes, Bézier curves, and darts while Walk Seam verifies matching seam lengths.',
        card1Badge: 'Matched 215mm',
        card2Title: 'Live 3D Fit & Hardware',
        card2Desc: 'Grab cloth in Live mode or run Settle, inspect Fit Map strain, open/close buttons & clasps, and pin 3D .STL ornaments.',
        card2Badge: 'Live · Fit Map · .STL',
        card3Title: 'True-Scale Body Forms',
        card3Desc: 'Switch ASTM female/male forms, sculpted wooden arms, or Shiba forms without distorting 2D measurements — 3D reveals true ease.',
        card3Badge: '2D Scale Locked',
      },
      slide3: {
        eyebrow: 'Co-Design & Export',
        title: 'AI Co-Designer, Safe Local Copies & 1:1 Print',
        desc: 'Experiment without fear: official templates stay pristine, every change is undoable, and patterns export straight to scissors.',
        card1Title: 'AI Co-Designer & History',
        card1Desc: 'Describe silhouette or fabric tweaks in plain language or attach reference images — jump back to any step with ⌘Z or History.',
        card1Badge: '⌘Z · Safe Proposals',
        card2Title: 'Guest Workspace · No Login',
        card2Desc: 'Edit templates freely in memory, or save a local Guest copy in your browser (optional 120h lab auto-clean, ★ pin, or .lunarproj file).',
        card2Badge: '120h · .lunarproj',
        card3Title: '1:1 Fabrication Export',
        card3Desc: 'Download tiled A4 / A0 PDFs with a 50mm calibration square, laser-ready SVG, or industry AAMA DXF with full craft layers.',
        card3Badge: 'A4/A0 · SVG · DXF',
        apiReadyBadge: 'AI Co-Designer Ready',
        apiSetupTitle: 'Optional: Connect DeepSeek, OpenAI, Anthropic, or Ollama',
        apiSetupBody: 'Open ✦ Co-Designer → ⚙ to choose DeepSeek Harness (25 tools, Anthropic-compatible), OpenAI-Compatible, Anthropic/Claude-Compatible, or Local Ollama — or pass DEEPSEEK_API_KEY / ANTHROPIC_API_KEY in Docker. All 2D/3D & 1:1 export tools work without a key.',
      },
      step4Header: 'Pick a Starter Example to begin',
    },
    resume: {
      eyebrow: 'Welcome back',
      prompt: (name) => `Continue working on "${name}"?`,
      meta: (rel, ret) => `Last edited ${rel} · ${ret}`,
      continueBtn: 'Continue Project',
      startFreshBtn: 'Stay on Fresh Template',
      browseAllBtn: 'All Projects',
      dismissLabel: 'Dismiss resume prompt',
    },
    time: {
      justNow: 'Just now',
      minsAgo: (m) => `${m}m ago`,
      hoursAgo: (h) => `${h}h ago`,
      daysAgo: (d) => `${d}d ago`,
      under1hLeft: '<1h left · Export',
      hoursLeftExport: (h) => `${h}h left · Export`,
      daysHoursLeft: (d, h) => `${d}d ${h}h left`,
      daysLeft: (d) => `${d}d left`,
    },
    projector: {
      badge: 'Cutting-Table Projector',
      calibrateMat: 'Calibrate 4-Pt',
      projectNest: 'Project & Nest',
      flatMat: 'Flat Mat',
      calibratedWarp: 'Warped 1:1',
      openPopout: '2nd Screen ↗',
      popoutConnected: '2nd Screen Live',
      fullscreen: 'Fullscreen',
      exitFullscreen: 'Exit Fullscreen',
      done: 'Done',
      calibrateHint: 'Drag TL/TR/BR/BL onto your physical mat · Arrows 1px · Alt 0.5px',
      resetCorners: 'Reset Corners',
      finishCalibrate: 'Start Projecting →',
      themeDark: 'Dark Cloth',
      themeLight: 'Light Cloth',
      themeBlueprint: 'Blueprint',
      lineWidth: 'Line',
      rulerGrid: 'Ruler Grid',
      seamMatch: 'Seam Match',
      grainLock: '90° Grain',
      markScar: 'Mark Scar',
      autoNest: 'Auto-Nest',
      layersBtn: 'Layers ▾',
      flipH: 'Flip H',
      flipV: 'Flip V',
      hidePiece: 'Hide',
      scarSelected: 'Hide Defect / Scar Marker',
      scarRadius: 'Radius',
      removeScar: 'Remove',
      scarPlaceHint: 'Click anywhere on the hide/mat to mark a scar or defect avoidance zone.',
      nestHint: 'Drag pieces to nest around leather scars or align fabric grain · Press F for Fullscreen.',
    },
  },

  zh: {
    localeName: '简体中文',
    domains: { apparel: '服装', pets: '宠物', leather: '皮具' },
    filterAll: '全部',
    header: {
      homeTooltip: '打开项目库与官方模板',
      guideTooltip: '重新查看 Studio 交互引导',
      guideLabel: '引导',
      languageTooltip: '切换界面语言',
      history: '历史',
      viewSplit: '3D + 2D',
      view3d: '3D',
      view2d: '2D',
      viewDraft: '制版桌',
      viewProject: '投影台',
      templatePill: '官方模板',
      modifiedPill: '已试改',
      guestSavedPill: '本地副本 · 已保存',
      saveCopy: '存为副本',
      reset: '还原',
      exportBtn: '导出 ▾',
      techBtn: '专业模式',
      coDesignerBtn: 'AI 协同',
      myProjectsGroup: '我的本地项目',
      exportA4: '打印 1:1 纸样 (A4 PDF)',
      exportA0: '大幅面 1:1 纸样 (A0 PDF)',
      exportSvg: '矢量裁片 (SVG)',
      exportDxf: 'CAD 纸样 (DXF)',
      exportSaveBundle: '保存项目文件 (.lunarproj)',
      exportOpenBundle: '打开项目文件 (.lunarproj)…',
      exportImportDxf: '导入 DXF 纸样…',
      exportResetTemplate: '还原当前模板试改',
    },
    mobile: {
      tabOverview: '总览',
      tab3d: '3D',
      tab2d: '2D',
      tabDesign: '设计',
      tabAi: 'AI',
      moreLabel: '更多功能',
      expandSheet: '展开',
      halfSheet: '半屏',
      closeSheet: '收起',
      languageSection: '界面语言',
      exportSection: '导出与文件',
      toolsSection: '工具',
    },
    tabs: {
      material: '面料材质',
      body: '人台体型',
      details: '工艺细节',
      drape: '悬垂效果',
      fitMap: '合体热力图',
      live: '实时拖拽',
      settle: '物理平衡',
      runDrape: '开始试穿',
      pauseDrape: '暂停',
    },
    home: {
      studioTag: '工作台',
      importBtn: '导入 ▾',
      openProjectFile: '打开项目文件…',
      importPatternFile: '导入 DXF 纸样…',
      guideBtn: '使用引导',
      returnToCanvas: '返回画布 (Esc)',
      myProjects: '我的项目',
      starterExamples: '官方模板',
      guestAutoCleanLabel: '访客模式 · 120小时自动清理',
      guestLocalLabel: '访客模式 · 本机浏览器存储',
      guestPopoverNote:
        '无需注册账号。官方模板始终只读；保存的副本仅存于当前浏览器本地。',
      autoCleanToggle: '120小时未操作自动清理',
      on: '开启',
      off: '关闭',
      clearGuestData: (n) => `清空本地访客项目 (${n})`,
      confirmClearGuestData: '再次点击以清空全部本地副本',
      cleanedNotice: (n) => `已自动清理 ${n} 个超过 120 小时未使用的访客副本。`,
      view3d: '3D 成品',
      view2dPattern: '2D 纸样',
      inset2d: '2D 纸样',
      inset3d: '3D 成品',
      openTemplate: '打开模板',
      startMyCopy: '创建我的副本',
      saveCurrentEdits: '保存当前试改',
      openProject: '打开项目',
      continueProject: '继续编辑',
      exportBundle: '导出 .lunarproj',
      openBadge: '当前打开',
      openModifiedBadge: '当前 · 已试改',
      keptLocally: '已固定保留',
      localBrowser: '本机存储',
      keptShort: '★ 已固定',
      guestCopySubtitle: (tpl, rel) =>
        `本地访客副本${tpl ? ` · 基于「${tpl}」` : ''} · 更新于 ${rel}。`,
      browseHint: '上下切换',
      canvasHint: '进入画布',
      pinTitle: '固定保留（不参与 120 小时自动清理）',
      unpinTitle: '取消固定（恢复 120 小时清理）',
      renameTitle: '重命名项目',
      duplicateTitle: '复制项目',
      deleteTitle: '删除项目',
      previewPending: '首次保存后自动生成 3D 封面',
    },
    onboarding: {
      skip: '跳过',
      back: '上一步',
      next: '下一步',
      chooseProjectCta: '选择开始项目',
      stepLabel: (s, t) => `第 ${s} / ${t} 步`,
      slide1: {
        eyebrow: '欢迎来到 LunarStitch',
        title: '一份活纸样，实时联动 3D 真实工艺',
        desc: '在同一套单一事实源中完成毫米级 2D 制版、实时 3D 物理垂坠试穿、实体五金扣件与 1:1 可打印裁片导出。',
        chipPattern: '2D 毫米制版',
        chipSync: '实时物理联动',
        chipCraft: '1:1 制作输出',
        caption2d: '权威 2D 纸样图层',
        caption3d: '服装 · 宠物 · 手工皮具',
        captionDomains: '真实布料、走线与五金结构',
      },
      slide2: {
        eyebrow: '核心交互一览',
        title: '拖拽改版、物理试穿与真实工艺细节',
        desc: '三种直观的交互方式，让你在浏览器里完成从打版到立体试衣的全流程。',
        card1Title: '统一 2D 制版桌',
        card1Desc: '所有裁片同铺一张毫米图纸，直接拖拽锚点、贝塞尔曲线与省道；底部 Walk Seam 实时核对缝长误差。',
        card1Badge: '缝长匹配 215mm',
        card2Title: '3D 实时试穿与扣件装饰',
        card2Desc: 'Live 模式直接抓拽布料或 Settle 物理平衡，切换合体热力图、开关纽扣/日字扣，往表面别上 3D .STL 徽章胸花。',
        card2Badge: 'Live · 热力图 · .STL',
        card3Title: '换人台不破坏版型尺寸',
        card3Desc: '自由切换男女装人台、雕塑木手或柴犬模型，2D 裁片保持真实毫米尺寸，3D 诚实反映松紧合体度。',
        card3Badge: '2D 真实尺寸锁定',
      },
      slide3: {
        eyebrow: 'AI 协同与实体制作',
        title: '自然语言协同改款、免登录本地工作区与 1:1 出图',
        desc: '官方模板随心试改不覆盖原版，每步操作可随时回退，最终图纸直接上剪刀与缝纫机。',
        card1Title: 'AI 协同设计与历史回溯',
        card1Desc: '用自然语言或上传参考图沟通改版与配色，所有提案均安全隔离，随时 ⌘Z 或在历史轴回跳。',
        card1Badge: '⌘Z · 安全改动提案',
        card2Title: '免登录访客工作区',
        card2Desc: '无需账号，点「存为副本」即可存至本机浏览器；支持 120 小时共用机房自动清理、★ 固定保留或导出 .lunarproj。',
        card2Badge: '120h 清理 · .lunarproj',
        card3Title: '1:1 实体制作导出',
        card3Desc: '一键导出带 50mm 校准块的 A4 / A0 拼接打印 PDF、激光切割 SVG 与标准 AAMA DXF 工业版型。',
        card3Badge: 'A4/A0 · SVG · DXF',
        apiReadyBadge: 'AI 协同已就绪',
        apiSetupTitle: '可选：接入 DeepSeek / OpenAI / Anthropic 兼容接口或本地 Ollama',
        apiSetupBody: '进入画布后点右上角 ✦ AI 协同 → ⚙，可选 DeepSeek Harness（支持任意 Anthropic 兼容地址与 25 个原生工具）、OpenAI 兼容、Anthropic/Claude 兼容或本地 Ollama；也可在 Docker 传入 DEEPSEEK_API_KEY / ANTHROPIC_API_KEY。不配密钥也能完整使用全部 2D/3D 与 1:1 导出。',
      },
      step4Header: '挑选一件作品，立刻开始体验',
    },
    resume: {
      eyebrow: '欢迎回来',
      prompt: (name) => `是否继续编辑上次的项目「${name}」？`,
      meta: (rel, ret) => `上次编辑：${rel} · ${ret}`,
      continueBtn: '继续上次项目',
      startFreshBtn: '留在全新模板',
      browseAllBtn: '浏览全部项目',
      dismissLabel: '关闭恢复提示',
    },
    time: {
      justNow: '刚刚',
      minsAgo: (m) => `${m} 分钟前`,
      hoursAgo: (h) => `${h} 小时前`,
      daysAgo: (d) => `${d} 天前`,
      under1hLeft: '不足 1 小时 · 建议导出',
      hoursLeftExport: (h) => `剩余 ${h} 小时 · 建议导出`,
      daysHoursLeft: (d, h) => `剩余 ${d}天 ${h}小时`,
      daysLeft: (d) => `剩余 ${d} 天`,
    },
    projector: {
      badge: '1:1 投影裁剪台',
      calibrateMat: '4点校准',
      projectNest: '光影排料',
      flatMat: '平面编辑',
      calibratedWarp: '1:1 透视预览',
      openPopout: '弹出投影副屏 ↗',
      popoutConnected: '副屏已联动',
      fullscreen: '全屏投射',
      exitFullscreen: '退出全屏',
      done: '完成',
      calibrateHint: '拖拽四角对齐桌面切割垫 · 方向键 1px · Alt+方向键 0.5px 微调',
      resetCorners: '重置四角',
      finishCalibrate: '开始投射 →',
      themeDark: '深色布料',
      themeLight: '浅色布料',
      themeBlueprint: '蓝图模式',
      lineWidth: '线宽',
      rulerGrid: '标尺网格',
      seamMatch: '缝边配对色',
      grainLock: '90° 丝绺锁角',
      markScar: '标记伤疤',
      autoNest: '自动排料',
      layersBtn: '图层与裁片 ▾',
      flipH: '水平镜像',
      flipV: '垂直镜像',
      hidePiece: '隐藏裁片',
      scarSelected: '原皮伤疤 / 避让区',
      scarRadius: '半径',
      removeScar: '删除',
      scarPlaceHint: '在投影桌面上点击任意位置，标记天然皮革伤疤或瑕疵避让圈。',
      nestHint: '直接拖拽单块裁片完成真皮避伤排料或布料对格 · 按 F 一键全屏投射。',
    },
  },

  ko: {
    localeName: '한국어',
    domains: { apparel: '의류', pets: '반려동물', leather: '가죽공예' },
    filterAll: '전체',
    header: {
      homeTooltip: '프로젝트 및 스타터 템플릿 열기',
      guideTooltip: '스튜디오 인터랙션 가이드 다시 보기',
      guideLabel: '가이드',
      languageTooltip: '언어 전환',
      history: '히스토리',
      viewSplit: '3D + 2D',
      view3d: '3D',
      view2d: '2D',
      viewDraft: '제도 테이블',
      viewProject: '프로젝터',
      templatePill: '템플릿',
      modifiedPill: '수정됨',
      guestSavedPill: '로컬 사본 · 저장됨',
      saveCopy: '사본 저장',
      reset: '초기화',
      exportBtn: '내보내기 ▾',
      techBtn: '전문가',
      coDesignerBtn: 'AI 코디자이너',
      myProjectsGroup: '내 로컬 프로젝트',
      exportA4: '1:1 패턴 인쇄 (A4 PDF)',
      exportA0: '1:1 대형 플로터 (A0 PDF)',
      exportSvg: '벡터 패턴 (SVG)',
      exportDxf: 'CAD 패턴 (DXF)',
      exportSaveBundle: '프로젝트 저장 (.lunarproj)',
      exportOpenBundle: '프로젝트 열기 (.lunarproj)…',
      exportImportDxf: 'DXF 패턴 가져오기…',
      exportResetTemplate: '템플릿 수정 초기화',
    },
    mobile: {
      tabOverview: '3D+2D',
      tab3d: '3D',
      tab2d: '2D',
      tabDesign: '디자인',
      tabAi: 'AI',
      moreLabel: '더 보기',
      expandSheet: '전체',
      halfSheet: '절반',
      closeSheet: '닫기',
      languageSection: '언어',
      exportSection: '내보내기 및 파일',
      toolsSection: '도구',
    },
    tabs: {
      material: '원단·소재',
      body: '바디폼',
      details: '봉제·디테일',
      drape: '드레이핑',
      fitMap: '핏 텐션 맵',
      live: '실시간',
      settle: '안정화',
      runDrape: '드레이프',
      pauseDrape: '일시정지',
    },
    home: {
      studioTag: '스튜디오',
      importBtn: '가져오기 ▾',
      openProjectFile: '프로젝트 열기…',
      importPatternFile: 'DXF 패턴 가져오기…',
      guideBtn: '가이드',
      returnToCanvas: '작업 캔버스로 돌아가기 (Esc)',
      myProjects: '내 프로젝트',
      starterExamples: '스타터 템플릿',
      guestAutoCleanLabel: '게스트 · 120시간 자동 정리',
      guestLocalLabel: '게스트 · 로컬 브라우저',
      guestPopoverNote:
        '회원가입 없이 사용합니다. 공식 템플릿은 읽기 전용이며 저장된 사본은 이 브라우저에 보관됩니다.',
      autoCleanToggle: '120시간 미사용 시 자동 정리',
      on: '켜짐',
      off: '꺼짐',
      clearGuestData: (n) => `게스트 데이터 삭제 (${n})`,
      confirmClearGuestData: '한 번 더 클릭하여 모두 삭제',
      cleanedNotice: (n) => `120시간 이상 사용하지 않은 게스트 프로젝트 ${n}개가 정리되었습니다.`,
      view3d: '3D 스튜디오',
      view2dPattern: '2D 패턴',
      inset2d: '2D 패턴',
      inset3d: '3D 스튜디오',
      openTemplate: '템플릿 열기',
      startMyCopy: '내 사본으로 시작',
      saveCurrentEdits: '현재 수정 저장',
      openProject: '프로젝트 열기',
      continueProject: '이어서 작업',
      exportBundle: '.lunarproj 내보내기',
      openBadge: '열림',
      openModifiedBadge: '열림 · 수정됨',
      keptLocally: '로컬 고정됨',
      localBrowser: '로컬 저장',
      keptShort: '★ 고정됨',
      guestCopySubtitle: (tpl, rel) =>
        `로컬 게스트 사본${tpl ? ` · 원본: ${tpl}` : ''} · ${rel} 수정.`,
      browseHint: '탐색',
      canvasHint: '캔버스',
      pinTitle: '로컬 고정 (120시간 자동 정리 제외)',
      unpinTitle: '고정 해제 (120시간 정리 적용)',
      renameTitle: '이름 바꾸기',
      duplicateTitle: '복제',
      deleteTitle: '삭제',
      previewPending: '첫 저장 후 3D 미리보기가 생성됩니다',
    },
    onboarding: {
      skip: '건너뛰기',
      back: '이전',
      next: '다음',
      chooseProjectCta: '프로젝트 선택하기',
      stepLabel: (s, t) => `${s} / ${t} 단계`,
      slide1: {
        eyebrow: 'LunarStitch에 오신 것을 환영합니다',
        title: '하나의 패턴, 살아있는 3D 봉제 공예',
        desc: '단일 원본 데이터에서 2D 정밀 제도, 실시간 3D 원단 시뮬레이션, 하드웨어, 1:1 실물 패턴 출력까지 한 번에 연결됩니다.',
        chipPattern: '2D 밀리미터 제도',
        chipSync: '실시간 물리 연동',
        chipCraft: '1:1 실물 제작 출력',
        caption2d: '표준 2D 패턴 레이어',
        caption3d: '의류 · 반려동물 · 가죽공예',
        captionDomains: '실제 원단·스티치·부자재 구조',
      },
      slide2: {
        eyebrow: '핵심 인터랙션',
        title: '패턴 수정, 3D 피팅 및 실제 부자재 제어',
        desc: '브라우저 안에서 패턴 제도와 입체 가봉을 자연스럽게 연결하는 세 가지 핵심 워크플로입니다.',
        card1Title: '통합 2D 제도 테이블',
        card1Desc: '모든 패턴 조각을 한 도면에 펼치고 점·베지어 곡선·다트를 드래그하세요. Walk Seam이 봉제선 길이를 실시간 대조합니다.',
        card1Badge: '봉제선 일치 215mm',
        card2Title: '실시간 3D 피팅 & 장식',
        card2Desc: 'Live에서 원단을 직접 당기거나 Settle로 안정화하고, 핏 텐션 맵·단추/버클 여닫기·3D .STL 브로치 부착을 체험하세요.',
        card2Badge: 'Live · 핏 맵 · .STL',
        card3Title: '실제 치수 유지 바디폼',
        card3Desc: '여성/남성 마네킹, 목재 팔, 시바견 폼을 바꿔도 2D 패턴 치수는 왜곡되지 않으며 3D에서 실제 여유분을 정직하게 보여줍니다.',
        card3Badge: '2D 실측 고정',
      },
      slide3: {
        eyebrow: 'AI 협업 & 1:1 출력',
        title: 'AI 코디자이너, 안전한 로컬 작업 및 실물 출력',
        desc: '공식 템플릿을 덮어쓸 걱정 없이 자유롭게 실험하고, 언제든 되돌리며, 완성된 패턴을 바로 재단할 수 있습니다.',
        card1Title: 'AI 코디자이너 & 히스토리',
        card1Desc: '자연어나 참고 이미지로 실루엣·소재 수정을 요청하세요. 모든 변경은 ⌘Z와 히스토리 타임라인으로 안전하게 되돌릴 수 있습니다.',
        card1Badge: '⌘Z · 안전한 제안',
        card2Title: '로그인 없는 게스트 워크스페이스',
        card2Desc: '계정 없이 사본을 브라우저에 저장하세요. 공용 실습실용 120시간 자동 정리, ★ 고정 보관, .lunarproj 백업을 지원합니다.',
        card2Badge: '120h · .lunarproj',
        card3Title: '1:1 실물 제작 내보내기',
        card3Desc: '50mm 검정 사각형이 포함된 분할 A4/A0 PDF, 레이저 커팅용 SVG, 산업 표준 AAMA DXF를 즉시 내려받을 수 있습니다.',
        card3Badge: 'A4/A0 · SVG · DXF',
        apiReadyBadge: 'AI 코디자이너 준비됨',
        apiSetupTitle: '선택 사항: DeepSeek · OpenAI · Anthropic 호환 또는 로컬 Ollama 연결',
        apiSetupBody: '우측 상단 ✦ AI 코디자이너 → ⚙에서 DeepSeek Harness(Anthropic 호환·25개 도구), OpenAI 호환, Anthropic/Claude 호환 또는 로컬 Ollama를 선택하거나 Docker에 DEEPSEEK_API_KEY / ANTHROPIC_API_KEY를 전달하세요. 키 없이도 2D·3D·1:1 출력이 모두 동작합니다.',
      },
      step4Header: '시작할 템플릿을 선택하세요',
    },
    resume: {
      eyebrow: '다시 오신 것을 환영합니다',
      prompt: (name) => `이전 프로젝트 "${name}" 작업을 이어서 하시겠습니까?`,
      meta: (rel, ret) => `최근 수정: ${rel} · ${ret}`,
      continueBtn: '이어서 작업하기',
      startFreshBtn: '새 템플릿 유지',
      browseAllBtn: '전체 프로젝트',
      dismissLabel: '알림 닫기',
    },
    time: {
      justNow: '방금 전',
      minsAgo: (m) => `${m}분 전`,
      hoursAgo: (h) => `${h}시간 전`,
      daysAgo: (d) => `${d}일 전`,
      under1hLeft: '1시간 미만 · 내보내기 권장',
      hoursLeftExport: (h) => `${h}시간 남음 · 내보내기 권장`,
      daysHoursLeft: (d, h) => `${d}일 ${h}시간 남음`,
      daysLeft: (d) => `${d}일 남음`,
    },
    projector: {
      badge: '1:1 커팅 프로젝터',
      calibrateMat: '4점 보정',
      projectNest: '투영 및 배치',
      flatMat: '평면 매트',
      calibratedWarp: '1:1 왜곡 보정',
      openPopout: '보조 화면 열기 ↗',
      popoutConnected: '보조 화면 연결됨',
      fullscreen: '전체 화면',
      exitFullscreen: '전체 화면 종료',
      done: '완료',
      calibrateHint: '4개 모서리를 커팅매트에 맞추세요 · 방향키 1px · Alt 0.5px 미세조정',
      resetCorners: '모서리 초기화',
      finishCalibrate: '투영 시작 →',
      themeDark: '어두운 원단',
      themeLight: '밝은 원단',
      themeBlueprint: '블루프린트',
      lineWidth: '선 굵기',
      rulerGrid: '눈금 격자',
      seamMatch: '봉제선 색상 매칭',
      grainLock: '90° 식서 고정',
      markScar: '흠집 표시',
      autoNest: '자동 배치',
      layersBtn: '레이어 ▾',
      flipH: '좌우 반전',
      flipV: '상하 반전',
      hidePiece: '숨기기',
      scarSelected: '가죽 흠집 / 회피 구역',
      scarRadius: '반경',
      removeScar: '삭제',
      scarPlaceHint: '가죽 원단의 흠집 위치를 클릭해 회피 원을 표시하세요.',
      nestHint: '개별 패턴을 드래그해 흠집을 피하거나 체크 무늬를 맞추세요 · F 전체 화면.',
    },
  },

  ms: {
    localeName: 'Bahasa Melayu',
    domains: { apparel: 'Pakaian', pets: 'Haiwan', leather: 'Kraf Kulit' },
    filterAll: 'Semua',
    header: {
      homeTooltip: 'Buka Projek & Templat Permulaan',
      guideTooltip: 'Main semula panduan interaktif Studio',
      guideLabel: 'Panduan',
      languageTooltip: 'Tukar bahasa studio',
      history: 'Sejarah',
      viewSplit: '3D + 2D',
      view3d: '3D',
      view2d: '2D',
      viewDraft: 'Draf',
      viewProject: 'Projektor',
      templatePill: 'Templat',
      modifiedPill: 'Diubahsuai',
      guestSavedPill: 'Tetamu · Disimpan',
      saveCopy: 'Simpan Salinan',
      reset: 'Set Semula',
      exportBtn: 'Eksport ▾',
      techBtn: 'Teknikal',
      coDesignerBtn: 'Reka Bersama AI',
      myProjectsGroup: 'Projek Saya',
      exportA4: 'Cetak Pola 1:1 (PDF A4)',
      exportA0: 'Plotter Pola 1:1 (PDF A0)',
      exportSvg: 'Pola Vektor (SVG)',
      exportDxf: 'Pola CAD (DXF)',
      exportSaveBundle: 'Simpan Projek (.lunarproj)',
      exportOpenBundle: 'Buka Projek (.lunarproj)…',
      exportImportDxf: 'Import Pola DXF…',
      exportResetTemplate: 'Set Semula Suntingan Templat',
    },
    mobile: {
      tabOverview: '3D+2D',
      tab3d: '3D',
      tab2d: '2D',
      tabDesign: 'Reka',
      tabAi: 'AI',
      moreLabel: 'Lagi tindakan',
      expandSheet: 'Penuh',
      halfSheet: 'Separuh',
      closeSheet: 'Tutup',
      languageSection: 'Bahasa',
      exportSection: 'Eksport & Fail',
      toolsSection: 'Alatan',
    },
    tabs: {
      material: 'Fabrik',
      body: 'Badan',
      details: 'Perincian',
      drape: 'Drape',
      fitMap: 'Peta Fit',
      live: 'Langsung',
      settle: 'Stabil',
      runDrape: 'Drape',
      pauseDrape: 'Jeda',
    },
    home: {
      studioTag: 'Studio',
      importBtn: 'Import ▾',
      openProjectFile: 'Buka Projek…',
      importPatternFile: 'Import Pola DXF…',
      guideBtn: 'Panduan',
      returnToCanvas: 'Kembali ke kanvas Studio (Esc)',
      myProjects: 'Projek Saya',
      starterExamples: 'Templat Permulaan',
      guestAutoCleanLabel: 'Tetamu · Auto-padam 120j',
      guestLocalLabel: 'Tetamu · Pelayar tempatan',
      guestPopoverNote:
        'Tiada log masuk diperlukan. Templat rasmi kekal baca-sahaja; salinan anda disimpan dalam pelayar ini.',
      autoCleanToggle: 'Auto-padam selepas 120 jam',
      on: 'AKTIF',
      off: 'MATI',
      clearGuestData: (n) => `Padam Data Tetamu (${n})`,
      confirmClearGuestData: 'Klik sekali lagi untuk padam semua',
      cleanedNotice: (n) => `${n} projek tetamu tidak aktif melebihi 120 jam telah dibersihkan.`,
      view3d: '3D',
      view2dPattern: 'Pola 2D',
      inset2d: 'Pola 2D',
      inset3d: 'Studio 3D',
      openTemplate: 'Buka Templat',
      startMyCopy: 'Mula Salinan Saya',
      saveCurrentEdits: 'Simpan Suntingan Semasa',
      openProject: 'Buka Projek',
      continueProject: 'Sambung Projek',
      exportBundle: 'Eksport .lunarproj',
      openBadge: 'Terbuka',
      openModifiedBadge: 'Terbuka · Diubah',
      keptLocally: 'Disimpan kekal',
      localBrowser: 'Simpanan lokal',
      keptShort: '★ Kekal',
      guestCopySubtitle: (tpl, rel) =>
        `Salinan Tetamu tempatan${tpl ? ` daripada ${tpl}` : ''} · Disunting ${rel}.`,
      browseHint: 'semak',
      canvasHint: 'kanvas',
      pinTitle: 'Kekalkan di lokal (kecuali auto-padam 120j)',
      unpinTitle: 'Nyahsemat (benarkan auto-padam 120j)',
      renameTitle: 'Tukar nama projek',
      duplicateTitle: 'Gandakan projek',
      deleteTitle: 'Padam projek',
      previewPending: 'Pratonton 3D dijana selepas simpanan pertama',
    },
    onboarding: {
      skip: 'Langkau',
      back: 'Kembali',
      next: 'Seterusnya',
      chooseProjectCta: 'Pilih Projek',
      stepLabel: (s, t) => `Langkah ${s} daripada ${t}`,
      slide1: {
        eyebrow: 'Selamat datang ke LunarStitch',
        title: 'Satu Pola Hidup. Kraf 3D Sebenar.',
        desc: 'Draf pola milimeter 2D dan lihat drape fizik 3D, perkakasan jahitan serta cetakan pola 1:1 daripada satu sumber tunggal.',
        chipPattern: 'Draf Milimeter 2D',
        chipSync: 'Segerak Fizik Langsung',
        chipCraft: 'Sedia Cetak 1:1',
        caption2d: 'Lapisan Pola 2D Rasmi',
        caption3d: 'Pakaian · Haiwan · Kraf Kulit',
        captionDomains: 'Fabrik, jahitan & perkakasan sebenar',
      },
      slide2: {
        eyebrow: 'Interaksi Utama',
        title: 'Bentuk Pola, Uji Fit & Kawal Perkakasan Sebenar',
        desc: 'Tiga aliran kerja taktil yang menghubungkan pendrafan pola rata dengan prototaip fizikal 3D.',
        card1Title: 'Meja Draf 2D Bersepadu',
        card1Desc: 'Semua kepingan di atas satu kertas milimeter. Seret nod, lengkung Bézier & lisu sementara Semak Kelim memadankan panjang kelim.',
        card1Badge: 'Kelim Padan 215mm',
        card2Title: 'Fit 3D Langsung & Perhiasan',
        card2Desc: 'Tarik kain dalam mod Langsung atau Stabil, semak Peta Fit, buka/tutup butang & kancing serta semat lencana .STL 3D.',
        card2Badge: 'Langsung · Peta Fit · .STL',
        card3Title: 'Patung Badan Skala Sebenar',
        card3Desc: 'Tukar patung wanita/lelaki ASTM, lengan kayu atau Shiba tanpa mengubah saiz 2D — 3D memaparkan kelonggaran sebenar.',
        card3Badge: 'Skala 2D Dikunci',
      },
      slide3: {
        eyebrow: 'Reka Bersama AI & Eksport',
        title: 'Pembantu AI, Salinan Tetamu Selamat & Cetakan 1:1',
        desc: 'Cuba dengan bebas tanpa merosakkan templat asal, undur sebarang langkah dan eksport terus untuk digunting.',
        card1Title: 'Reka Bersama AI & Sejarah',
        card1Desc: 'Nyatakan perubahan potongan atau fabrik atau muat naik gambar rujukan — undur pada bila-bila masa melalui ⌘Z atau Sejarah.',
        card1Badge: '⌘Z · Cadangan Selamat',
        card2Title: 'Ruang Tetamu · Tanpa Akaun',
        card2Desc: 'Ubah templat dalam memori atau simpan salinan lokal dalam pelayar (pilihan auto-padam 120j, ★ semat, atau fail .lunarproj).',
        card2Badge: '120j · .lunarproj',
        card3Title: 'Eksport Fabrikasi 1:1',
        card3Desc: 'Muat turun PDF A4 / A0 berjubin dengan petak kalibrasi 50mm, vektor SVG potongan laser atau DXF AAMA industri.',
        card3Badge: 'A4/A0 · SVG · DXF',
        apiReadyBadge: 'AI Sedia Digunakan',
        apiSetupTitle: 'Pilihan: Sambung DeepSeek, OpenAI, Anthropic atau Ollama',
        apiSetupBody: 'Buka ✦ Reka Bersama AI → ⚙ untuk pilih DeepSeek Harness (serasi Anthropic · 25 alat), Serasi OpenAI, Serasi Anthropic/Claude, atau Ollama tempatan — atau tetapkan DEEPSEEK_API_KEY / ANTHROPIC_API_KEY dalam Docker. Semua alat 2D/3D & eksport 1:1 berfungsi tanpa kunci.',
      },
      step4Header: 'Pilih Templat Permulaan untuk bermula',
    },
    resume: {
      eyebrow: 'Selamat kembali',
      prompt: (name) => `Sambung kerja pada "${name}"?`,
      meta: (rel, ret) => `Disunting ${rel} · ${ret}`,
      continueBtn: 'Sambung Projek',
      startFreshBtn: 'Kekal pada Templat Baru',
      browseAllBtn: 'Semua Projek',
      dismissLabel: 'Tutup cadangan sambung',
    },
    time: {
      justNow: 'Baru sebentar tadi',
      minsAgo: (m) => `${m} min lalu`,
      hoursAgo: (h) => `${h} jam lalu`,
      daysAgo: (d) => `${d} hari lalu`,
      under1hLeft: '<1 jam lagi · Eksport',
      hoursLeftExport: (h) => `${h} jam lagi · Eksport`,
      daysHoursLeft: (d, h) => `${d}h ${h}j lagi`,
      daysLeft: (d) => `${d} hari lagi`,
    },
    projector: {
      badge: 'Projektor Meja Potong 1:1',
      calibrateMat: 'Kalibrasi 4-Penjuru',
      projectNest: 'Unjur & Susun',
      flatMat: 'Tikar Rata',
      calibratedWarp: 'Herotan 1:1',
      openPopout: 'Skrin Kedua ↗',
      popoutConnected: 'Skrin Kedua Aktif',
      fullscreen: 'Skrin Penuh',
      exitFullscreen: 'Keluar Skrin Penuh',
      done: 'Selesai',
      calibrateHint: 'Seret 4 penjuru ke tikar potong · Kekunci anak panah 1px · Alt 0.5px',
      resetCorners: 'Set Semula',
      finishCalibrate: 'Mula Unjuran →',
      themeDark: 'Fabrik Gelap',
      themeLight: 'Fabrik Cerah',
      themeBlueprint: 'Pelan Biru',
      lineWidth: 'Garis',
      rulerGrid: 'Grid Pembaris',
      seamMatch: 'Padanan Kelim',
      grainLock: 'Kunci Ira 90°',
      markScar: 'Tanda Parut',
      autoNest: 'Auto-Susun',
      layersBtn: 'Lapisan ▾',
      flipH: 'Songsang H',
      flipV: 'Songsang V',
      hidePiece: 'Sembunyi',
      scarSelected: 'Penanda Parut Kulit',
      scarRadius: 'Jejari',
      removeScar: 'Padam',
      scarPlaceHint: 'Klik mana-mana pada tikar untuk menanda parut kulit yang perlu dielakkan.',
      nestHint: 'Seret kepingan pola untuk elak parut kulit atau selaras corak · Tekan F untuk skrin penuh.',
    },
  },
};

export function isStudioLocale(value: unknown): value is StudioLocale {
  return value === 'en' || value === 'zh' || value === 'ko' || value === 'ms';
}

export function detectInitialLocale(opts?: {
  stored?: string | null;
  navigatorLanguage?: string | null;
}): StudioLocale {
  const stored =
    opts && 'stored' in opts
      ? opts.stored
      : typeof window !== 'undefined'
        ? (() => {
            try {
              return window.localStorage.getItem(STUDIO_LOCALE_STORAGE_KEY);
            } catch {
              return null;
            }
          })()
        : null;
  if (isStudioLocale(stored)) return stored;

  const navLang =
    opts && 'navigatorLanguage' in opts
      ? opts.navigatorLanguage
      : typeof navigator !== 'undefined'
        ? navigator.language
        : null;
  const lower = (navLang ?? '').toLowerCase();
  if (lower.startsWith('zh')) return 'zh';
  if (lower.startsWith('ko')) return 'ko';
  if (lower.startsWith('ms') || lower.startsWith('id')) return 'ms';
  return 'en';
}

export function saveStudioLocale(locale: StudioLocale): void {
  if (typeof window === 'undefined') return;
  try {
    window.localStorage.setItem(STUDIO_LOCALE_STORAGE_KEY, locale);
  } catch {
    // Ignore storage quota / private mode failures
  }
}

export function loadHasCompletedOnboarding(): boolean {
  if (typeof window === 'undefined') return false;
  try {
    return window.localStorage.getItem(STUDIO_ONBOARDED_STORAGE_KEY) === '1';
  } catch {
    return false;
  }
}

export function markOnboardingCompleted(): void {
  if (typeof window === 'undefined') return;
  try {
    window.localStorage.setItem(STUDIO_ONBOARDED_STORAGE_KEY, '1');
  } catch {
    // Ignore storage failures
  }
}

export function loadLastGuestProjectId(): string | null {
  if (typeof window === 'undefined') return null;
  try {
    return window.localStorage.getItem(STUDIO_LAST_GUEST_STORAGE_KEY) || null;
  } catch {
    return null;
  }
}

export function saveLastGuestProjectId(projectId: string | null): void {
  if (typeof window === 'undefined') return;
  try {
    if (projectId) {
      window.localStorage.setItem(STUDIO_LAST_GUEST_STORAGE_KEY, projectId);
    } else {
      window.localStorage.removeItem(STUDIO_LAST_GUEST_STORAGE_KEY);
    }
  } catch {
    // Ignore storage failures
  }
}

export function formatLocalizedRelativeTime(
  timestampMs: number,
  locale: StudioLocale,
  nowMs = Date.now(),
): string {
  const t = STUDIO_STRINGS[locale].time;
  const diffSec = Math.max(0, Math.floor((nowMs - timestampMs) / 1000));
  if (diffSec < 45) return t.justNow;
  const diffMin = Math.floor(diffSec / 60);
  if (diffMin < 60) return t.minsAgo(diffMin);
  const diffHr = Math.floor(diffMin / 60);
  if (diffHr < 24) return t.hoursAgo(diffHr);
  const diffDay = Math.floor(diffHr / 24);
  return t.daysAgo(diffDay);
}

export function formatLocalizedRetention(
  lastActiveMs: number,
  autoCleanEnabled: boolean,
  pinned: boolean,
  locale: StudioLocale,
  nowMs = Date.now(),
): { label: string; isUrgent: boolean } {
  const s = STUDIO_STRINGS[locale];
  if (pinned) return { label: s.home.keptLocally, isUrgent: false };
  if (!autoCleanEnabled) return { label: s.home.localBrowser, isUrgent: false };
  const retentionMs = 120 * 60 * 60 * 1000;
  const urgentMs = 24 * 60 * 60 * 1000;
  const remainingMs = Math.max(0, retentionMs - Math.max(0, nowMs - lastActiveMs));
  const totalHours = Math.ceil(remainingMs / (60 * 60 * 1000));
  if (totalHours <= 1) return { label: s.time.under1hLeft, isUrgent: true };
  if (totalHours < 24) return { label: s.time.hoursLeftExport(totalHours), isUrgent: true };
  const days = Math.floor(totalHours / 24);
  const remHours = totalHours % 24;
  return {
    label: remHours > 0 ? s.time.daysHoursLeft(days, remHours) : s.time.daysLeft(days),
    isUrgent: remainingMs <= urgentMs,
  };
}
