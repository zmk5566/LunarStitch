import type {
  FabricationManifest,
  FabricationManifestDiff,
} from '@lunarstitch/plugin-fabrication';

export interface ManifestDiffBlockProps {
  diff: FabricationManifestDiff;
  candidateManifest?: FabricationManifest;
}

function fmtNum(val: number): string {
  if (Math.abs(val) < 1e-6) return '0';
  return Number(val.toFixed(3)).toString();
}

export function ManifestDiffBlock({ diff, candidateManifest }: ManifestDiffBlockProps) {
  const blockerCount = candidateManifest?.blockers.length ?? diff.newBlockers.length;
  const hwChanges = diff.hardwareChanges ?? [];
  return (
    <div className="chat-manifest-diff" data-testid="proposal-manifest-diff">
      <div className="chat-manifest-diff-head">
        <span>Pre-Cut Fabrication Manifest</span>
        <span
          className={`status-pill ${
            diff.readyForCutAfter ? 'ok' : diff.newBlockers.length > 0 ? 'err' : ''
          }`}
        >
          {diff.readyForCutAfter ? 'Ready ✓' : `Blocked (${blockerCount})`}
        </span>
      </div>
      {diff.newBlockers.length > 0 && (
        <div className="chat-manifest-diff-row err">
          <strong>New Blockers:</strong> {diff.newBlockers.join(', ')}
        </div>
      )}
      {diff.resolvedBlockers.length > 0 && (
        <div className="chat-manifest-diff-row ok">
          <strong>Resolved:</strong> {diff.resolvedBlockers.join(', ')}
        </div>
      )}
      {diff.panelCutDeltas.length > 0 && (
        <div className="chat-manifest-diff-row">
          <strong>CUT Size:</strong>{' '}
          {diff.panelCutDeltas
            .map((d) => {
              const b = d.beforeCutMm
                ? `${d.beforeCutMm.width.toFixed(1)}×${d.beforeCutMm.height.toFixed(1)}`
                : 'none';
              const a = d.afterCutMm
                ? `${d.afterCutMm.width.toFixed(1)}×${d.afterCutMm.height.toFixed(1)}`
                : 'removed';
              return `${d.panelName} (${b} → ${a} mm)`;
            })
            .join(' · ')}
        </div>
      )}
      {diff.seamChanges.length > 0 && (
        <div className="chat-manifest-diff-row">
          <strong>Seams:</strong>{' '}
          {diff.seamChanges
            .map((s) => {
              const holes =
                s.holeCountBefore !== s.holeCountAfter
                  ? ` ${s.holeCountBefore ?? 0}→${s.holeCountAfter ?? 0} holes`
                  : '';
              const tol =
                s.toleranceBefore !== s.toleranceAfter
                  ? ` tol:${String(s.toleranceBefore)}→${String(s.toleranceAfter)}`
                  : '';
              return `${s.seamName}${holes}${tol}`;
            })
            .join(' · ')}
        </div>
      )}
      {diff.closureChanges.length > 0 && (
        <div className="chat-manifest-diff-row">
          <strong>Closures:</strong>{' '}
          {diff.closureChanges
            .map((c) => {
              const parts: string[] = [];
              if (c.kindBefore !== c.kindAfter) {
                parts.push(`${c.kindBefore ?? 'none'} → ${c.kindAfter ?? 'removed'}`);
              } else if (c.kindAfter) {
                parts.push(c.kindAfter);
              }
              if (
                c.diameterBeforeMm !== c.diameterAfterMm &&
                Math.abs((c.diameterBeforeMm ?? 0) - (c.diameterAfterMm ?? 0)) > 1e-6
              ) {
                parts.push(`Ø ${fmtNum(c.diameterBeforeMm ?? 0)}→${fmtNum(c.diameterAfterMm ?? 0)} mm`);
              }
              if (
                c.holeDiameterBeforeMm !== c.holeDiameterAfterMm &&
                Math.abs((c.holeDiameterBeforeMm ?? 0) - (c.holeDiameterAfterMm ?? 0)) > 1e-6
              ) {
                parts.push(
                  `hole Ø ${fmtNum(c.holeDiameterBeforeMm ?? 0)}→${fmtNum(c.holeDiameterAfterMm ?? 0)} mm`,
                );
              }
              if (
                c.prongSpacingBeforeMm !== c.prongSpacingAfterMm &&
                Math.abs((c.prongSpacingBeforeMm ?? 0) - (c.prongSpacingAfterMm ?? 0)) > 1e-6
              ) {
                parts.push(
                  `prong ${fmtNum(c.prongSpacingBeforeMm ?? 0)}→${fmtNum(c.prongSpacingAfterMm ?? 0)} mm`,
                );
              }
              if (
                c.slotsBefore !== c.slotsAfter &&
                (c.slotsBefore ?? 0) !== (c.slotsAfter ?? 0)
              ) {
                parts.push(`slots ${c.slotsBefore ?? 0}→${c.slotsAfter ?? 0}`);
              }
              if (
                c.adjustRangeBeforeMm !== c.adjustRangeAfterMm &&
                Math.abs((c.adjustRangeBeforeMm ?? 0) - (c.adjustRangeAfterMm ?? 0)) > 1e-6
              ) {
                parts.push(
                  `range ${fmtNum(c.adjustRangeBeforeMm ?? 0)}→${fmtNum(c.adjustRangeAfterMm ?? 0)} mm`,
                );
              }
              if (
                c.activeOffsetBeforeMm !== c.activeOffsetAfterMm &&
                Math.abs((c.activeOffsetBeforeMm ?? 0) - (c.activeOffsetAfterMm ?? 0)) > 1e-6
              ) {
                parts.push(
                  `offset ${fmtNum(c.activeOffsetBeforeMm ?? 0)}→${fmtNum(c.activeOffsetAfterMm ?? 0)} mm`,
                );
              }
              if (
                c.adjustAngleBeforeDeg !== c.adjustAngleAfterDeg &&
                Math.abs((c.adjustAngleBeforeDeg ?? 0) - (c.adjustAngleAfterDeg ?? 0)) > 1e-4
              ) {
                parts.push(
                  `axis ${fmtNum(c.adjustAngleBeforeDeg ?? 0)}°→${fmtNum(c.adjustAngleAfterDeg ?? 0)}°`,
                );
              }
              if (
                c.hardwareWidthBeforeMm !== c.hardwareWidthAfterMm &&
                Math.abs((c.hardwareWidthBeforeMm ?? 0) - (c.hardwareWidthAfterMm ?? 0)) > 1e-6
              ) {
                parts.push(
                  `width ${fmtNum(c.hardwareWidthBeforeMm ?? 0)}→${fmtNum(c.hardwareWidthAfterMm ?? 0)} mm`,
                );
              }
              if (
                c.hardwareLengthBeforeMm !== c.hardwareLengthAfterMm &&
                Math.abs((c.hardwareLengthBeforeMm ?? 0) - (c.hardwareLengthAfterMm ?? 0)) > 1e-6
              ) {
                parts.push(
                  `length ${fmtNum(c.hardwareLengthBeforeMm ?? 0)}→${fmtNum(c.hardwareLengthAfterMm ?? 0)} mm`,
                );
              }
              if (c.movedMm > 1e-6) {
                parts.push(`moved ${fmtNum(c.movedMm)} mm`);
              }
              if (c.rotatedDeg > 1e-4) {
                parts.push(`rot ${fmtNum(c.angleBeforeDeg ?? 0)}°→${fmtNum(c.angleAfterDeg ?? 0)}°`);
              }
              return `${c.closureName} (${parts.join(', ')})`;
            })
            .join(' · ')}
        </div>
      )}
      {hwChanges.length > 0 && (
        <div className="chat-manifest-diff-row">
          <strong>Hardware:</strong>{' '}
          {hwChanges
            .map((h) => {
              const parts: string[] = [];
              if (h.kindBefore !== h.kindAfter) {
                parts.push(`${h.kindBefore ?? 'none'} → ${h.kindAfter ?? 'removed'}`);
              } else if (h.kindAfter) {
                parts.push(h.kindAfter);
              }
              if (
                h.diameterBeforeMm !== h.diameterAfterMm &&
                Math.abs((h.diameterBeforeMm ?? 0) - (h.diameterAfterMm ?? 0)) > 1e-6
              ) {
                parts.push(`Ø ${fmtNum(h.diameterBeforeMm ?? 0)}→${fmtNum(h.diameterAfterMm ?? 0)} mm`);
              }
              if (
                h.holeDiameterBeforeMm !== h.holeDiameterAfterMm &&
                Math.abs((h.holeDiameterBeforeMm ?? 0) - (h.holeDiameterAfterMm ?? 0)) > 1e-6
              ) {
                parts.push(
                  `hole Ø ${fmtNum(h.holeDiameterBeforeMm ?? 0)}→${fmtNum(h.holeDiameterAfterMm ?? 0)} mm`,
                );
              }
              if (
                h.lengthBeforeMm !== h.lengthAfterMm &&
                Math.abs((h.lengthBeforeMm ?? 0) - (h.lengthAfterMm ?? 0)) > 1e-6
              ) {
                parts.push(`len ${fmtNum(h.lengthBeforeMm ?? 0)}→${fmtNum(h.lengthAfterMm ?? 0)} mm`);
              }
              if (h.movedMm > 1e-6) {
                parts.push(`moved ${fmtNum(h.movedMm)} mm`);
              }
              if (h.rotatedDeg > 1e-4) {
                parts.push(`rot ${fmtNum(h.angleBeforeDeg ?? 0)}°→${fmtNum(h.angleAfterDeg ?? 0)}°`);
              }
              return `${h.hardwareName} (${parts.join(', ')})`;
            })
            .join(' · ')}
        </div>
      )}
    </div>
  );
}
