import type { Point3D } from '@lunarstitch/core';

export type MannequinJointName =
  | 'pelvis'
  | 'spine'
  | 'neck'
  | 'shoulder_l'
  | 'elbow_l'
  | 'wrist_l'
  | 'shoulder_r'
  | 'elbow_r'
  | 'wrist_r'
  | 'hip_l'
  | 'knee_l'
  | 'ankle_l'
  | 'hip_r'
  | 'knee_r'
  | 'ankle_r';

export type MannequinPoseId = 'atelier_stand' | 'relaxed_stance' | 'walk_stride' | 'seated_check';

export interface MannequinJointSpec {
  name: MannequinJointName;
  parent: MannequinJointName | null;
  /** Bind-pose world position in meters (Y-up, +Z front). */
  restPosition: Point3D;
  /** Local Euler XYZ joint rotation in radians (0,0,0 in atelier_stand bind pose). */
  rotationRad: [number, number, number];
}

export interface CompiledMannequinRig {
  schemaVersion: 'lunarstitch.mannequin-rig/1';
  poseId: MannequinPoseId;
  joints: Record<MannequinJointName, MannequinJointSpec>;
  jointOrder: MannequinJointName[];
}

export interface BoneTransform3D {
  origin: Point3D;
  /** Column-major 3x3 rotation matrix entries [m00,m01,m02, m10,m11,m12, m20,m21,m22] in row-major order. */
  rot: [number, number, number, number, number, number, number, number, number];
}

export const POSE_PRESET_ROTATIONS: Record<
  MannequinPoseId,
  Partial<Record<MannequinJointName, [number, number, number]>>
> = {
  atelier_stand: {},
  relaxed_stance: {
    hip_l: [-0.05, 0.04, 0.03],
    knee_l: [0.06, 0, 0],
    hip_r: [0.03, -0.05, -0.02],
  },
  walk_stride: {
    hip_l: [-0.32, 0, 0.02],
    knee_l: [0.18, 0, 0],
    hip_r: [0.24, 0, -0.02],
    knee_r: [0.28, 0, 0],
    shoulder_l: [0.18, 0, 0],
    shoulder_r: [-0.16, 0, 0],
  },
  seated_check: {
    hip_l: [-1.42, 0.05, 0.04],
    knee_l: [1.48, 0, 0],
    hip_r: [-1.42, -0.05, -0.04],
    knee_r: [1.48, 0, 0],
  },
};

type Mat3 = [number, number, number, number, number, number, number, number, number];

function eulerXyzToMat3(rx: number, ry: number, rz: number): Mat3 {
  const cx = Math.cos(rx);
  const sx = Math.sin(rx);
  const cy = Math.cos(ry);
  const sy = Math.sin(ry);
  const cz = Math.cos(rz);
  const sz = Math.sin(rz);
  // R = Rz * Ry * Rx
  return [
    cy * cz,
    cz * sx * sy - cx * sz,
    cx * cz * sy + sx * sz,
    cy * sz,
    cx * cz + sx * sy * sz,
    cx * sy * sz - cz * sx,
    -sy,
    cy * sx,
    cx * cy,
  ];
}

function mulMat3(a: Mat3, b: Mat3): Mat3 {
  return [
    a[0] * b[0] + a[1] * b[3] + a[2] * b[6],
    a[0] * b[1] + a[1] * b[4] + a[2] * b[7],
    a[0] * b[2] + a[1] * b[5] + a[2] * b[8],
    a[3] * b[0] + a[4] * b[3] + a[5] * b[6],
    a[3] * b[1] + a[4] * b[4] + a[5] * b[7],
    a[3] * b[2] + a[4] * b[5] + a[5] * b[8],
    a[6] * b[0] + a[7] * b[3] + a[8] * b[6],
    a[6] * b[1] + a[7] * b[4] + a[8] * b[7],
    a[6] * b[2] + a[7] * b[5] + a[8] * b[8],
  ];
}

function mulMat3Vec(m: Mat3, v: Point3D): Point3D {
  return {
    x: m[0] * v.x + m[1] * v.y + m[2] * v.z,
    y: m[3] * v.x + m[4] * v.y + m[5] * v.z,
    z: m[6] * v.x + m[7] * v.y + m[8] * v.z,
  };
}

/**
 * Evaluates world-space bone transforms for every joint in the mannequin rig
 * under a named pose or explicit joint angle overrides (forward kinematics).
 */
export function evaluateMannequinRig(
  rig: CompiledMannequinRig,
  poseOverrides?: Partial<Record<MannequinJointName, [number, number, number]>>,
): Record<MannequinJointName, BoneTransform3D> {
  const result = {} as Record<MannequinJointName, BoneTransform3D>;
  const identity: Mat3 = [1, 0, 0, 0, 1, 0, 0, 0, 1];

  for (const jointName of rig.jointOrder) {
    const spec = rig.joints[jointName];
    const [rx, ry, rz] = poseOverrides?.[jointName] ?? spec.rotationRad;
    const localRot = eulerXyzToMat3(rx, ry, rz);

    if (!spec.parent) {
      result[jointName] = {
        origin: { ...spec.restPosition },
        rot: mulMat3(identity, localRot),
      };
      continue;
    }

    const parentSpec = rig.joints[spec.parent];
    const parentXf = result[spec.parent];
    const localOffset: Point3D = {
      x: spec.restPosition.x - parentSpec.restPosition.x,
      y: spec.restPosition.y - parentSpec.restPosition.y,
      z: spec.restPosition.z - parentSpec.restPosition.z,
    };
    const rotatedOffset = mulMat3Vec(parentXf.rot, localOffset);
    result[jointName] = {
      origin: {
        x: parentXf.origin.x + rotatedOffset.x,
        y: parentXf.origin.y + rotatedOffset.y,
        z: parentXf.origin.z + rotatedOffset.z,
      },
      rot: mulMat3(parentXf.rot, localRot),
    };
  }
  return result;
}

/**
 * Transforms a bind-pose 3D point by a single joint's relative delta from bind pose
 * (foundation for LBS skinning & synchronized collider updates when posing).
 */
export function transformPointByJoint(
  pt: Point3D,
  bindOrigin: Point3D,
  posed: BoneTransform3D,
): Point3D {
  const rel: Point3D = {
    x: pt.x - bindOrigin.x,
    y: pt.y - bindOrigin.y,
    z: pt.z - bindOrigin.z,
  };
  const r = mulMat3Vec(posed.rot, rel);
  return {
    x: posed.origin.x + r.x,
    y: posed.origin.y + r.y,
    z: posed.origin.z + r.z,
  };
}
