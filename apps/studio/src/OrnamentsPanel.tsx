import { useRef, useState } from 'react';
import type { LunarIr } from '@lunarstitch/core';
import {
  BUILTIN_ORNAMENT_CATALOG,
  type BuiltinOrnamentId,
  type CustomStlAsset,
  type EmbellishmentPlacement,
  type OrnamentFinish,
  type OrnamentMountKind,
} from '@lunarstitch/plugin-embellishment';

export type OrnamentBrushTarget =
  | { kind: 'builtin'; presetId: BuiltinOrnamentId }
  | { kind: 'stl'; assetId: string };

interface OrnamentsPanelProps {
  enabled: boolean;
  ir: LunarIr | null;
  placements: EmbellishmentPlacement[];
  customAssets: CustomStlAsset[];
  selectedOrnamentId: string | null;
  pinModeTarget: OrnamentBrushTarget | null;
  onStartPinMode: (target: OrnamentBrushTarget | null) => void;
  onQuickPlace: (target: OrnamentBrushTarget) => void;
  onUploadStl: (file: File) => void;
  onSelectOrnament: (id: string | null) => void;
  onUpdateOrnament: (
    id: string,
    patch: Partial<Omit<EmbellishmentPlacement, 'id'>>,
    label: string,
    coalesceKey?: string,
  ) => void;
  onRemoveOrnament: (id: string) => void;
  onExportStl: (id: string) => void;
}

const FINISH_OPTIONS: Array<{ value: OrnamentFinish; label: string }> = [
  { value: 'antique_brass', label: 'Antique Brass' },
  { value: 'silver_nickel', label: 'Silver Nickel' },
  { value: 'matte_black', label: 'Matte Black' },
  { value: 'enamel', label: 'Cloisonné Enamel' },
  { value: 'porcelain', label: 'Porcelain' },
  { value: 'fabric_matte', label: 'Matte Fabric' },
];

const ORNAMENT_SWATCHES: Array<{ hex: string; label: string }> = [
  { hex: '#c8a055', label: 'Antique Brass' },
  { hex: '#cbd5e1', label: 'Sterling Silver' },
  { hex: '#27272a', label: 'Obsidian' },
  { hex: '#c97b84', label: 'Dusty Rose' },
  { hex: '#f4efe6', label: 'Ivory Porcelain' },
  { hex: '#1e3a5f', label: 'Midnight Enamel' },
];

function humanizePanel(name: string): string {
  return name
    .split('_')
    .map((w) => (w ? w[0].toUpperCase() + w.slice(1) : ''))
    .join(' ');
}

export function OrnamentsPanel({
  enabled,
  ir,
  placements,
  customAssets,
  selectedOrnamentId,
  pinModeTarget,
  onStartPinMode,
  onQuickPlace,
  onUploadStl,
  onSelectOrnament,
  onUpdateOrnament,
  onRemoveOrnament,
  onExportStl,
}: OrnamentsPanelProps) {
  const [activeBrush, setActiveBrush] = useState<OrnamentBrushTarget>({
    kind: 'builtin',
    presetId: 'lunarstitch_badge',
  });
  const fileInputRef = useRef<HTMLInputElement | null>(null);

  if (!enabled) {
    return (
      <section className="calm-section">
        <div className="calm-section-head">
          <span>Ornaments &amp; Badges</span>
          <span className="calm-badge-soft">Disabled</span>
        </div>
        <div className="calm-card">
          <div className="calm-note">
            Enable <code>@lunarstitch/plugin-embellishment</code> in Plugins to pin 3D badges,
            sculpted flowers, or custom .STL meshes.
          </div>
        </div>
      </section>
    );
  }

  const resolvedBrush: OrnamentBrushTarget =
    activeBrush.kind === 'stl' && !customAssets.some((a) => a.id === activeBrush.assetId)
      ? { kind: 'builtin', presetId: 'lunarstitch_badge' }
      : activeBrush;

  const isPinActive = pinModeTarget !== null;
  const selected = placements.find((p) => p.id === selectedOrnamentId) ?? null;
  const selectedPanelMeta = selected && ir ? ir.panels[selected.panel] : null;
  const maxLocalX = Math.max(40, Math.round(selectedPanelMeta?.width ?? 280));
  const maxLocalY = Math.max(40, Math.round(selectedPanelMeta?.height ?? 380));

  return (
    <section className="calm-section">
      <div className="calm-section-head">
        <span>Ornaments &amp; Badges</span>
        <span className="calm-badge-soft">
          {placements.length > 0 ? `${placements.length} placed` : '3D + STL'}
        </span>
      </div>

      <div className="calm-card ornament-card">
        <div className="ornament-preset-grid" role="group" aria-label="Built-in ornament presets">
          {BUILTIN_ORNAMENT_CATALOG.map((item) => {
            const isActive =
              resolvedBrush.kind === 'builtin' && resolvedBrush.presetId === item.id;
            return (
              <button
                key={item.id}
                type="button"
                className={`ornament-preset-btn ${isActive ? 'active' : ''}`}
                onClick={() => {
                  const next: OrnamentBrushTarget = { kind: 'builtin', presetId: item.id };
                  setActiveBrush(next);
                  if (isPinActive) onStartPinMode(next);
                }}
                title={item.description}
              >
                <span
                  className="swatch-dot"
                  style={{ background: item.defaultColorHex, width: 9, height: 9 }}
                />
                <span>{item.shortLabel}</span>
              </button>
            );
          })}
        </div>

        {customAssets.length > 0 && (
          <div className="ornament-custom-row">
            {customAssets.map((asset) => {
              const isActive =
                resolvedBrush.kind === 'stl' && resolvedBrush.assetId === asset.id;
              return (
                <button
                  key={asset.id}
                  type="button"
                  className={`ornament-preset-btn ${isActive ? 'active' : ''}`}
                  onClick={() => {
                    const next: OrnamentBrushTarget = { kind: 'stl', assetId: asset.id };
                    setActiveBrush(next);
                    if (isPinActive) onStartPinMode(next);
                  }}
                  title={`${asset.fileName} (${asset.triangleCount} triangles)`}
                >
                  <span className="ornament-stl-tag">STL</span>
                  <span>{asset.name}</span>
                </button>
              );
            })}
          </div>
        )}

        <div className="ornament-action-row">
          <button
            type="button"
            className={isPinActive ? 'primary' : ''}
            onClick={() => onStartPinMode(isPinActive ? null : resolvedBrush)}
            title="Click anywhere on the 3D garment or bag surface to place this ornament"
          >
            {isPinActive ? 'Cancel Pin' : 'Pin on 3D'}
          </button>
          <button
            type="button"
            className="primary"
            onClick={() => onQuickPlace(resolvedBrush)}
            title="Place immediately onto the front bodice or bag flap"
          >
            + Place
          </button>
          <button
            type="button"
            onClick={() => fileInputRef.current?.click()}
            title="Upload any ASCII or Binary .STL ornament mesh"
          >
            Upload .STL
          </button>
          <input
            ref={fileInputRef}
            type="file"
            accept=".stl"
            style={{ display: 'none' }}
            onChange={(e) => {
              const f = e.target.files?.[0];
              if (f) onUploadStl(f);
              e.target.value = '';
            }}
          />
        </div>

        {placements.length > 0 && (
          <div className="ornament-placed-list">
            {placements.map((p) => {
              const isSel = p.id === selectedOrnamentId;
              return (
                <div
                  key={p.id}
                  className={`ornament-placed-row ${isSel ? 'selected' : ''}`}
                  onClick={() => onSelectOrnament(isSel ? null : p.id)}
                  role="button"
                  tabIndex={0}
                  onKeyDown={(e) => {
                    if (e.key === 'Enter' || e.key === ' ') {
                      e.preventDefault();
                      onSelectOrnament(isSel ? null : p.id);
                    }
                  }}
                >
                  <span className="swatch-dot" style={{ background: p.colorHex }} />
                  <div className="ornament-placed-meta">
                    <div className="ornament-placed-name">{p.name}</div>
                    <div className="ornament-placed-sub">
                      {humanizePanel(p.panel)} · {Math.round(p.sizeMm)}mm · {p.massGrams}g
                    </div>
                  </div>
                  <button
                    type="button"
                    className="ornament-row-remove"
                    aria-label={`Remove ${p.name}`}
                    title={`Remove ${p.name}`}
                    onClick={(e) => {
                      e.stopPropagation();
                      onRemoveOrnament(p.id);
                    }}
                  >
                    ×
                  </button>
                </div>
              );
            })}
          </div>
        )}

        {selected && (
          <div className="ornament-inspector">
            <div className="ornament-inspector-head">
              <strong>{selected.name}</strong>
              <span className="ornament-panel-tag">{humanizePanel(selected.panel)}</span>
            </div>

            <div className="ornament-slider-row">
              <div className="ornament-slider-label">
                <span>Size</span>
                <span>{Math.round(selected.sizeMm)} mm</span>
              </div>
              <input
                type="range"
                min={12}
                max={110}
                step={1}
                value={selected.sizeMm}
                onChange={(e) =>
                  onUpdateOrnament(
                    selected.id,
                    { sizeMm: Number(e.target.value) },
                    `Resize ${selected.name} → ${e.target.value}mm`,
                    `orn-size:${selected.id}`,
                  )
                }
              />
            </div>

            <div className="ornament-slider-row">
              <div className="ornament-slider-label">
                <span>Rotation</span>
                <span>{Math.round(selected.rotationDeg)}°</span>
              </div>
              <input
                type="range"
                min={-180}
                max={180}
                step={5}
                value={selected.rotationDeg}
                onChange={(e) =>
                  onUpdateOrnament(
                    selected.id,
                    { rotationDeg: Number(e.target.value) },
                    `Rotate ${selected.name} → ${e.target.value}°`,
                    `orn-rot:${selected.id}`,
                  )
                }
              />
            </div>

            <div className="ornament-slider-row">
              <div className="ornament-slider-label">
                <span>Weight (drape)</span>
                <span>{selected.massGrams.toFixed(0)} g</span>
              </div>
              <input
                type="range"
                min={0}
                max={80}
                step={1}
                value={selected.massGrams}
                onChange={(e) =>
                  onUpdateOrnament(
                    selected.id,
                    { massGrams: Number(e.target.value) },
                    `Weight ${selected.name} → ${e.target.value}g`,
                    `orn-mass:${selected.id}`,
                  )
                }
              />
            </div>

            <div className="ornament-pos-grid">
              <div className="ornament-slider-row">
                <div className="ornament-slider-label">
                  <span>Pos X</span>
                  <span>{Math.round(selected.localXMm)} mm</span>
                </div>
                <input
                  type="range"
                  min={0}
                  max={maxLocalX}
                  step={1}
                  value={Math.max(0, Math.min(maxLocalX, selected.localXMm))}
                  onChange={(e) =>
                    onUpdateOrnament(
                      selected.id,
                      { localXMm: Number(e.target.value) },
                      `Move ${selected.name}`,
                      `orn-pos:${selected.id}`,
                    )
                  }
                />
              </div>
              <div className="ornament-slider-row">
                <div className="ornament-slider-label">
                  <span>Pos Y</span>
                  <span>{Math.round(selected.localYMm)} mm</span>
                </div>
                <input
                  type="range"
                  min={0}
                  max={maxLocalY}
                  step={1}
                  value={Math.max(0, Math.min(maxLocalY, selected.localYMm))}
                  onChange={(e) =>
                    onUpdateOrnament(
                      selected.id,
                      { localYMm: Number(e.target.value) },
                      `Move ${selected.name}`,
                      `orn-pos:${selected.id}`,
                    )
                  }
                />
              </div>
            </div>

            <div className="control-row">
              <label htmlFor="ornament-finish-select">Finish</label>
              <select
                id="ornament-finish-select"
                value={selected.finish}
                onChange={(e) =>
                  onUpdateOrnament(
                    selected.id,
                    { finish: e.target.value as OrnamentFinish },
                    `Finish ${selected.name} → ${e.target.value}`,
                  )
                }
              >
                {FINISH_OPTIONS.map((opt) => (
                  <option key={opt.value} value={opt.value}>
                    {opt.label}
                  </option>
                ))}
              </select>
            </div>

            <div className="ornament-swatch-row">
              {ORNAMENT_SWATCHES.map((sw) => (
                <button
                  key={sw.hex}
                  type="button"
                  className={`ornament-swatch-btn ${
                    selected.colorHex.toLowerCase() === sw.hex.toLowerCase() ? 'active' : ''
                  }`}
                  style={{ background: sw.hex }}
                  title={sw.label}
                  aria-label={`Set ornament color to ${sw.label}`}
                  onClick={() =>
                    onUpdateOrnament(
                      selected.id,
                      { colorHex: sw.hex },
                      `Color ${selected.name} → ${sw.label}`,
                    )
                  }
                />
              ))}
              <input
                type="color"
                className="ornament-color-input"
                value={selected.colorHex}
                aria-label="Custom ornament color"
                onChange={(e) =>
                  onUpdateOrnament(
                    selected.id,
                    { colorHex: e.target.value },
                    `Color ${selected.name} → ${e.target.value}`,
                    `orn-color:${selected.id}`,
                  )
                }
              />
            </div>

            <div className="control-row">
              <label>2D Mark</label>
              <div className="segmented-control">
                {(['pin', 'sew', 'rivet'] as OrnamentMountKind[]).map((mk) => (
                  <button
                    key={mk}
                    type="button"
                    className={selected.mountKind === mk ? 'active' : ''}
                    onClick={() =>
                      onUpdateOrnament(
                        selected.id,
                        { mountKind: mk },
                        `Mount ${selected.name} → ${mk}`,
                      )
                    }
                  >
                    {mk === 'pin' ? 'Pin' : mk === 'sew' ? 'Sew' : 'Rivet'}
                  </button>
                ))}
              </div>
            </div>

            {selected.presetId === 'sculpted_rosette' && (
              <div className="ornament-rosette-box">
                <div className="ornament-rosette-title">Rosette Sculpt</div>
                <div className="ornament-slider-row">
                  <div className="ornament-slider-label">
                    <span>Petals</span>
                    <span>{selected.presetParams?.petals ?? 7}</span>
                  </div>
                  <input
                    type="range"
                    min={5}
                    max={12}
                    step={1}
                    value={selected.presetParams?.petals ?? 7}
                    onChange={(e) =>
                      onUpdateOrnament(
                        selected.id,
                        {
                          presetParams: {
                            ...selected.presetParams,
                            petals: Number(e.target.value),
                          },
                        },
                        `Rosette petals → ${e.target.value}`,
                        `orn-petals:${selected.id}`,
                      )
                    }
                  />
                </div>
                <div className="ornament-slider-row">
                  <div className="ornament-slider-label">
                    <span>Layers</span>
                    <span>{selected.presetParams?.layers ?? 3}</span>
                  </div>
                  <input
                    type="range"
                    min={2}
                    max={5}
                    step={1}
                    value={selected.presetParams?.layers ?? 3}
                    onChange={(e) =>
                      onUpdateOrnament(
                        selected.id,
                        {
                          presetParams: {
                            ...selected.presetParams,
                            layers: Number(e.target.value),
                          },
                        },
                        `Rosette layers → ${e.target.value}`,
                        `orn-layers:${selected.id}`,
                      )
                    }
                  />
                </div>
                <div className="ornament-slider-row">
                  <div className="ornament-slider-label">
                    <span>Bloom</span>
                    <span>{Math.round((selected.presetParams?.bloom ?? 0.75) * 100)}%</span>
                  </div>
                  <input
                    type="range"
                    min={30}
                    max={100}
                    step={5}
                    value={Math.round((selected.presetParams?.bloom ?? 0.75) * 100)}
                    onChange={(e) =>
                      onUpdateOrnament(
                        selected.id,
                        {
                          presetParams: {
                            ...selected.presetParams,
                            bloom: Number(e.target.value) / 100,
                          },
                        },
                        `Rosette bloom → ${e.target.value}%`,
                        `orn-bloom:${selected.id}`,
                      )
                    }
                  />
                </div>
              </div>
            )}

            <div className="ornament-footer-actions">
              <button
                type="button"
                onClick={() =>
                  onUpdateOrnament(
                    selected.id,
                    { flipSide: !selected.flipSide },
                    `Flip ${selected.name}`,
                  )
                }
                title="Mount ornament on the interior/reverse face of the panel"
              >
                {selected.flipSide ? 'Side: Inner' : 'Side: Outer'}
              </button>
              <button
                type="button"
                className="primary"
                onClick={() => onExportStl(selected.id)}
                title="Download 3D-printable binary .STL scaled to exact physical millimeters"
              >
                Export .STL
              </button>
              <button
                type="button"
                onClick={() => onRemoveOrnament(selected.id)}
              >
                Remove
              </button>
            </div>
          </div>
        )}
      </div>
    </section>
  );
}
