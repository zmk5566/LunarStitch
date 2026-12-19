import { useCallback, useEffect, useRef, useState } from 'react';

export interface ColorSwatch {
  label: string;
  hex: string;
}

export interface ColorWheelPickerProps {
  value: string;
  swatches: ColorSwatch[];
  onChange: (hex: string) => void;
  ariaLabel?: string;
}

interface HsvColor {
  h: number; // 0..360
  s: number; // 0..1
  v: number; // 0..1
}

function clamp(n: number, min: number, max: number): number {
  return Math.min(max, Math.max(min, n));
}

export function hexToHsv(hex: string): HsvColor {
  const clean = hex.replace('#', '').trim();
  if (!/^[0-9a-fA-F]{6}$/.test(clean)) return { h: 35, s: 0.4, v: 0.65 };
  const r = parseInt(clean.slice(0, 2), 16) / 255;
  const g = parseInt(clean.slice(2, 4), 16) / 255;
  const b = parseInt(clean.slice(4, 6), 16) / 255;
  const max = Math.max(r, g, b);
  const min = Math.min(r, g, b);
  const d = max - min;
  let h = 0;
  if (d > 1e-6) {
    if (max === r) h = 60 * (((g - b) / d) % 6);
    else if (max === g) h = 60 * ((b - r) / d + 2);
    else h = 60 * ((r - g) / d + 4);
  }
  if (h < 0) h += 360;
  const s = max <= 1e-6 ? 0 : d / max;
  return { h, s, v: max };
}

export function hsvToHex({ h, s, v }: HsvColor): string {
  const hh = ((h % 360) + 360) % 360;
  const c = v * s;
  const x = c * (1 - Math.abs(((hh / 60) % 2) - 1));
  const m = v - c;
  let r = 0;
  let g = 0;
  let b = 0;
  if (hh < 60) [r, g, b] = [c, x, 0];
  else if (hh < 120) [r, g, b] = [x, c, 0];
  else if (hh < 180) [r, g, b] = [0, c, x];
  else if (hh < 240) [r, g, b] = [0, x, c];
  else if (hh < 300) [r, g, b] = [x, 0, c];
  else [r, g, b] = [c, 0, x];
  const toHex = (u: number) =>
    Math.round(clamp(u + m, 0, 1) * 255)
      .toString(16)
      .padStart(2, '0');
  return `#${toHex(r)}${toHex(g)}${toHex(b)}`.toUpperCase();
}

const WHEEL_SIZE = 110;
const WHEEL_CENTER = WHEEL_SIZE / 2;
const WHEEL_RADIUS = WHEEL_SIZE / 2 - 3;

/**
 * Tactile atelier Color Wheel (polar Hue + Saturation disc + Value/Brightness rail + curated swatches).
 * Drag directly on the color wheel for natural fabric/leather tinting without OS popups.
 */
export function ColorWheelPicker({
  value,
  swatches,
  onChange,
  ariaLabel = 'Color wheel',
}: ColorWheelPickerProps) {
  const [hsv, setHsv] = useState<HsvColor>(() => hexToHsv(value));
  const [hexDraft, setHexDraft] = useState(value.toUpperCase());
  const wheelCanvasRef = useRef<HTMLCanvasElement | null>(null);
  const wheelBoxRef = useRef<HTMLDivElement | null>(null);
  const draggingRef = useRef(false);

  useEffect(() => {
    const upper = value.toUpperCase();
    setHexDraft(upper);
    // Avoid snapping Hue to 0 when user drags near grey/white while holding pointer
    if (!draggingRef.current) {
      const next = hexToHsv(upper);
      setHsv((prev) => ({
        h: next.s < 0.01 ? prev.h : next.h,
        s: next.s,
        v: next.v,
      }));
    }
  }, [value]);

  // Paint crisp HSV polar color wheel reflecting active Value (brightness)
  useEffect(() => {
    const canvas = wheelCanvasRef.current;
    if (!canvas) return;
    const ctx = canvas.getContext('2d');
    if (!ctx) return;

    const dpr = Math.min(window.devicePixelRatio || 1, 2);
    const px = Math.round(WHEEL_SIZE * dpr);
    if (canvas.width !== px || canvas.height !== px) {
      canvas.width = px;
      canvas.height = px;
    }

    const img = ctx.createImageData(px, px);
    const data = img.data;
    const cx = px / 2;
    const cy = px / 2;
    const rad = WHEEL_RADIUS * dpr;
    const val = clamp(hsv.v, 0.12, 1);

    for (let y = 0; y < px; y += 1) {
      for (let x = 0; x < px; x += 1) {
        const dx = x - cx;
        const dy = y - cy;
        const dist = Math.hypot(dx, dy);
        const idx = (y * px + x) * 4;
        if (dist > rad + 1) {
          data[idx + 3] = 0;
          continue;
        }
        const sat = clamp(dist / rad, 0, 1);
        let deg = (Math.atan2(dy, dx) * 180) / Math.PI;
        if (deg < 0) deg += 360;

        const c = val * sat;
        const xx = c * (1 - Math.abs(((deg / 60) % 2) - 1));
        const m = val - c;
        let r = 0;
        let g = 0;
        let b = 0;
        if (deg < 60) [r, g, b] = [c, xx, 0];
        else if (deg < 120) [r, g, b] = [xx, c, 0];
        else if (deg < 180) [r, g, b] = [0, c, xx];
        else if (deg < 240) [r, g, b] = [0, xx, c];
        else if (deg < 300) [r, g, b] = [xx, 0, c];
        else [r, g, b] = [c, 0, xx];

        const edgeAlpha = dist > rad - 1 ? clamp(1 - (dist - (rad - 1)) / 2, 0, 1) : 1;
        data[idx] = Math.round((r + m) * 255);
        data[idx + 1] = Math.round((g + m) * 255);
        data[idx + 2] = Math.round((b + m) * 255);
        data[idx + 3] = Math.round(edgeAlpha * 255);
      }
    }
    ctx.putImageData(img, 0, 0);
  }, [hsv.v]);

  const emitHsv = useCallback(
    (next: HsvColor) => {
      setHsv(next);
      const hex = hsvToHex(next);
      setHexDraft(hex);
      onChange(hex);
    },
    [onChange],
  );

  const pickAtPointer = useCallback(
    (clientX: number, clientY: number) => {
      const box = wheelBoxRef.current;
      if (!box) return;
      const rect = box.getBoundingClientRect();
      const dx = clientX - (rect.left + rect.width / 2);
      const dy = clientY - (rect.top + rect.height / 2);
      const maxR = Math.max(1, (rect.width / 2) * (WHEEL_RADIUS / WHEEL_CENTER));
      const sat = clamp(Math.hypot(dx, dy) / maxR, 0, 1);
      let deg = (Math.atan2(dy, dx) * 180) / Math.PI;
      if (deg < 0) deg += 360;
      emitHsv({ h: deg, s: sat, v: hsv.v });
    },
    [emitHsv, hsv.v],
  );

  const handleWheelPointerDown = (e: React.PointerEvent<HTMLDivElement>) => {
    if (e.button !== 0) return;
    e.preventDefault();
    draggingRef.current = true;
    pickAtPointer(e.clientX, e.clientY);

    const onMove = (ev: PointerEvent) => {
      pickAtPointer(ev.clientX, ev.clientY);
    };
    const onUp = () => {
      draggingRef.current = false;
      window.removeEventListener('pointermove', onMove);
      window.removeEventListener('pointerup', onUp);
      window.removeEventListener('pointercancel', onUp);
    };
    window.addEventListener('pointermove', onMove);
    window.addEventListener('pointerup', onUp);
    window.addEventListener('pointercancel', onUp);
  };

  const radAngle = (hsv.h * Math.PI) / 180;
  const cursorX = WHEEL_CENTER + Math.cos(radAngle) * hsv.s * WHEEL_RADIUS;
  const cursorY = WHEEL_CENTER + Math.sin(radAngle) * hsv.s * WHEEL_RADIUS;
  const fullBrightHex = hsvToHex({ h: hsv.h, s: hsv.s, v: 1 });

  return (
    <div className="color-wheel-panel" aria-label={ariaLabel}>
      <div className="color-wheel-top">
        <div
          ref={wheelBoxRef}
          className="color-wheel-disc"
          style={{ width: WHEEL_SIZE, height: WHEEL_SIZE }}
          onPointerDown={handleWheelPointerDown}
          title="Drag across wheel to choose hue and saturation"
        >
          <canvas
            ref={wheelCanvasRef}
            style={{ width: WHEEL_SIZE, height: WHEEL_SIZE, display: 'block' }}
          />
          <span
            className="color-wheel-thumb"
            style={{
              left: cursorX,
              top: cursorY,
              background: hsvToHex(hsv),
            }}
          />
        </div>

        <div className="color-wheel-side">
          <div className="color-wheel-preview-row">
            <span
              className="color-wheel-big-swatch"
              style={{ background: hsvToHex(hsv) }}
              aria-hidden="true"
            />
            <input
              type="text"
              className="color-hex-input"
              aria-label="Hex color code"
              value={hexDraft}
              maxLength={7}
              onChange={(e) => {
                const raw = e.target.value.toUpperCase();
                setHexDraft(raw);
                if (/^#[0-9A-F]{6}$/.test(raw)) {
                  const parsed = hexToHsv(raw);
                  setHsv(parsed);
                  onChange(raw);
                }
              }}
            />
          </div>

          <div className="control-stack">
            <div className="control-row">
              <label>Tone</label>
              <span className="mono-val">{Math.round(hsv.v * 100)}%</span>
            </div>
            <input
              type="range"
              className="value-slider"
              min={8}
              max={100}
              step={1}
              aria-label="Color brightness"
              value={Math.round(hsv.v * 100)}
              style={{
                background: `linear-gradient(90deg, #141414 0%, ${fullBrightHex} 100%)`,
              }}
              onChange={(e) =>
                emitHsv({ h: hsv.h, s: hsv.s, v: Number(e.target.value) / 100 })
              }
            />
          </div>

          <div className="color-wheel-swatches" role="list" aria-label="Curated studio swatches">
            {swatches.map((sw) => {
              const active = sw.hex.toUpperCase() === value.toUpperCase();
              return (
                <button
                  key={sw.hex}
                  type="button"
                  className={`atelier-swatch-btn ${active ? 'active' : ''}`}
                  style={{ background: sw.hex }}
                  title={`${sw.label} (${sw.hex})`}
                  aria-label={`${sw.label} ${sw.hex}`}
                  onClick={() => {
                    const parsed = hexToHsv(sw.hex);
                    setHsv(parsed);
                    setHexDraft(sw.hex.toUpperCase());
                    onChange(sw.hex.toUpperCase());
                  }}
                />
              );
            })}
          </div>
        </div>
      </div>
    </div>
  );
}
