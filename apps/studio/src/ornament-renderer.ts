import * as THREE from 'three';
import type { PanelMesh3D } from '@lunarstitch/core';
import {
  evaluateSurfaceFrame,
  findBarycentricAttachment,
  type BarycentricAttachment,
  type EmbellishmentPlacement,
  type EvaluateSurfaceFrameOptions,
  type OrnamentFinish,
  type OrnamentGeometryData,
} from '@lunarstitch/plugin-embellishment';

export interface RenderedOrnamentEntry {
  placement: EmbellishmentPlacement;
  geometry: OrnamentGeometryData;
  group: THREE.Group;
  mesh: THREE.Mesh;
  selectionRing: THREE.Mesh;
  attachment: BarycentricAttachment | null;
}

const _basisMat = new THREE.Matrix4();
const _quat = new THREE.Quaternion();

export function createOrnamentMaterial(
  finish: OrnamentFinish,
  colorHex: string,
): THREE.MeshPhysicalMaterial {
  const color = new THREE.Color(colorHex || '#c8a055');
  switch (finish) {
    case 'antique_brass':
      return new THREE.MeshPhysicalMaterial({
        color,
        metalness: 0.52,
        roughness: 0.26,
        clearcoat: 0.48,
        clearcoatRoughness: 0.16,
      });
    case 'silver_nickel':
      return new THREE.MeshPhysicalMaterial({
        color,
        metalness: 0.56,
        roughness: 0.2,
        clearcoat: 0.52,
        clearcoatRoughness: 0.12,
      });
    case 'matte_black':
      return new THREE.MeshPhysicalMaterial({
        color,
        metalness: 0.28,
        roughness: 0.46,
        clearcoat: 0.18,
        clearcoatRoughness: 0.34,
      });
    case 'enamel':
      return new THREE.MeshPhysicalMaterial({
        color,
        metalness: 0.08,
        roughness: 0.14,
        clearcoat: 0.94,
        clearcoatRoughness: 0.06,
      });
    case 'porcelain':
      return new THREE.MeshPhysicalMaterial({
        color,
        metalness: 0.02,
        roughness: 0.22,
        clearcoat: 0.72,
        clearcoatRoughness: 0.12,
      });
    case 'fabric_matte':
    default:
      return new THREE.MeshPhysicalMaterial({
        color,
        metalness: 0.0,
        roughness: 0.84,
        sheen: 0.58,
        sheenRoughness: 0.55,
        sheenColor: color.clone().lerp(new THREE.Color('#ffffff'), 0.35),
      });
  }
}

export function buildOrnamentMeshEntry(
  placement: EmbellishmentPlacement,
  geometry: OrnamentGeometryData,
  panelMesh: PanelMesh3D | undefined,
  selected: boolean,
): RenderedOrnamentEntry {
  const bufGeo = new THREE.BufferGeometry();
  bufGeo.setAttribute('position', new THREE.BufferAttribute(geometry.positions.slice(), 3));
  bufGeo.setAttribute('normal', new THREE.BufferAttribute(geometry.normals.slice(), 3));
  bufGeo.computeBoundingSphere();

  const mat = createOrnamentMaterial(placement.finish, placement.colorHex);
  const mesh = new THREE.Mesh(bufGeo, mat);
  mesh.castShadow = false;
  mesh.receiveShadow = false;
  mesh.renderOrder = 15;
  mesh.userData.ornamentId = placement.id;
  mesh.userData.panelName = placement.panel;

  // Selection halo ring in normalized unit space (r=0.53..0.58 at z=0.01)
  const ringGeo = new THREE.RingGeometry(0.53, 0.59, 44);
  const ringMat = new THREE.MeshBasicMaterial({
    color: 0x0f766e,
    side: THREE.DoubleSide,
    depthTest: true,
  });
  const selectionRing = new THREE.Mesh(ringGeo, ringMat);
  selectionRing.position.z = 0.012;
  selectionRing.visible = selected;
  selectionRing.renderOrder = 16;

  const group = new THREE.Group();
  group.add(mesh);
  group.add(selectionRing);
  group.userData.ornamentId = placement.id;

  const attachment = panelMesh
    ? findBarycentricAttachment(panelMesh, placement.localXMm, placement.localYMm)
    : null;

  return {
    placement,
    geometry,
    group,
    mesh,
    selectionRing,
    attachment,
  };
}

/**
 * Updates an ornament's world transform in-place at 60fps from live `panelMesh`
 * vertex positions, keeping its mounting back flush against cloth/leather folds.
 */
export function updateOrnamentTransform(
  entry: RenderedOrnamentEntry,
  panelMesh: PanelMesh3D | undefined,
  smoothNormals: Float32Array | undefined,
  outwardRef: EvaluateSurfaceFrameOptions['outwardRef'],
  extraSurfaceLiftMm = 0,
): void {
  if (!panelMesh) {
    entry.group.visible = false;
    return;
  }
  if (!entry.attachment) {
    entry.attachment = findBarycentricAttachment(
      panelMesh,
      entry.placement.localXMm,
      entry.placement.localYMm,
    );
  }
  if (!entry.attachment) {
    entry.group.visible = false;
    return;
  }

  const frame = evaluateSurfaceFrame(panelMesh, entry.attachment, {
    smoothNormals,
    outwardRef,
    flipSide: entry.placement.flipSide,
    rotationDeg: entry.placement.rotationDeg,
    liftMm: entry.placement.liftMm + extraSurfaceLiftMm,
  });

  const [ux, uy, uz] = frame.tangentU;
  const [vx, vy, vz] = frame.bitangentV;
  const [nx, ny, nz] = frame.normal;

  // Orthonormal column basis: local X -> tangentU, local Y -> bitangentV, local Z -> outward normal
  _basisMat.set(
    ux, vx, nx, 0,
    uy, vy, ny, 0,
    uz, vz, nz, 0,
    0, 0, 0, 1,
  );
  _quat.setFromRotationMatrix(_basisMat);

  const scaleM = Math.max(0.005, entry.placement.sizeMm * 0.001);
  entry.group.visible = true;
  entry.group.position.set(frame.origin[0], frame.origin[1], frame.origin[2]);
  entry.group.quaternion.copy(_quat);
  entry.group.scale.set(scaleM, scaleM, scaleM);
}
