// ============================================================
// RUBBLE-X — hierarchical hexapod-to-sphere robot rig
// One rig, nested pivot groups, meshes are never swapped.
//   outer (world x/z + heading)
//    └ rig (chassis height)
//       └ roll (sphere roll)
//          ├ chassis, turret, beacon ring, power core
//          ├ module bay + pod
//          ├ 6 legs: coxa(yaw) → femur → tibia → foot pad
//          ├ 6 shell hinges (scaled about the chassis centre)
//          └ lock rings
// Simulated robot. Not connected to hardware.
// ============================================================
import { useMemo, useRef } from 'react'
import { useFrame } from '@react-three/fiber'
import { Html, RoundedBox } from '@react-three/drei'
import * as THREE from 'three'
import { transformFactors } from '../lib/robotMode.ts'

export const SPHERE_R = 0.8

const COXA = 0.12
const FEMUR = 0.3
const TIBIA = 0.38
const PAD = 0.045
const HIP_DY = -0.02
const ROW_Z = [-0.26, 0, 0.26] // front (-Z), middle, rear
const BASE_YAW = [0.5, 0, -0.5] // front legs angle forward, rear legs back
const STAND = {
  CRAWLING: { femur: 0.6, tibAbs: -1.15, yawScale: 1 },
  ADAPTIVE: { femur: 0.35, tibAbs: -0.35, yawScale: 1.3 },
}
const FOLDED_FEMUR = 1.5
const FOLDED_TIBIA = -2.95
const SHELL_OPEN = 1.5
const SHELL_THETA_START = 0.18 * Math.PI
const SHELL_THETA_LEN = 0.64 * Math.PI
const HINGE_THETA = SHELL_THETA_START
// Hinge point on the sphere surface, in the panel's local frame (panel faces -X).
const HINGE = new THREE.Vector3(-Math.sin(HINGE_THETA) * SPHERE_R, Math.cos(HINGE_THETA) * SPHERE_R, 0)

const C = { cyan: '#38BDF8', amber: '#F59E0B', green: '#10B981', red: '#EF4444' }

interface LegDef { side: 1 | -1; row: 0 | 1 | 2; group: 0 | 1 }
const LEGS: LegDef[] = []
for (const side of [1, -1] as const) {
  for (const row of [0, 1, 2] as const) {
    LEGS.push({ side, row, group: (side === 1) === (row % 2 === 0) ? 0 : 1 })
  }
}

function setRef<T>(arr: React.MutableRefObject<(T | null)[]>, i: number) {
  return (el: T | null) => {
    arr.current[i] = el
  }
}

const { lerp, damp } = THREE.MathUtils

export interface RobotView {
  x: number
  z: number
  /** Controller heading in radians (forward = sin h, cos h). */
  heading: number
  mode: 'CRAWLING' | 'ADAPTIVE' | 'TRANSFORMING' | 'SPHERICAL'
  progress: number
  stopped: boolean
  faulted: boolean
  deployed: boolean
  gripperExtended: boolean
  docked: 'DETACHED' | 'MEDICAL_POD' | 'DEBRIS_GRIPPER_POD'
  dockingAt: number | null
}

/** The rig below was written for a prototype state shape. This maps controller telemetry onto it. */
function toLegacy(v: RobotView) {
  return {
    robot: {
      // Prototype heading is clockwise with forward = (sin H, -cos H). The controller uses forward = (sin h, cos h).
      position: { x: v.x, y: 0, z: v.z, heading: Math.PI - v.heading },
      operatingMode: v.mode, transformationProgress: v.progress, stopped: v.stopped,
      fault: v.faulted ? ('COMMS_LOSS' as const) : null, deployed: v.deployed, gripperExtended: v.gripperExtended,
    },
    moduleBay: { docked: v.docked, dockingAt: v.dockingAt },
  }
}

export default function RobotMesh({ view }: { view: RobotView }) {
  const state = toLegacy(view)
  const stateRef = useRef(state)
  stateRef.current = state

  const outer = useRef<THREE.Group>(null)
  const rig = useRef<THREE.Group>(null)
  const roll = useRef<THREE.Group>(null)
  const turret = useRef<THREE.Group>(null)
  const shells = useRef<THREE.Group>(null)
  const lockRings = useRef<THREE.Group>(null)
  const podGroup = useRef<THREE.Group>(null)
  const gripArm = useRef<THREE.Group>(null)
  const coxa = useRef<(THREE.Group | null)[]>([])
  const femur = useRef<(THREE.Group | null)[]>([])
  const tibia = useRef<(THREE.Group | null)[]>([])
  const hinges = useRef<(THREE.Group | null)[]>([])
  const claws = useRef<(THREE.Group | null)[]>([])

  const anim = useRef({
    init: false,
    heading: 0,
    phase: 0,
    amp: 0,
    adaptT: 0,
    rollX: 0,
    rollZ: 0,
    podOffset: 0,
    lastDockAt: null as number | null,
    clawOpen: 0.08,
    gripZ: 0.28,
  })

  const mats = useMemo(() => {
    const titanium = new THREE.MeshStandardMaterial({ color: '#8593a3', metalness: 0.8, roughness: 0.4 })
    const darkTitanium = new THREE.MeshStandardMaterial({ color: '#566373', metalness: 0.8, roughness: 0.45 })
    const joint = new THREE.MeshStandardMaterial({ color: '#8a97a6', metalness: 1, roughness: 0.28 })
    const rubber = new THREE.MeshStandardMaterial({ color: '#14171b', metalness: 0, roughness: 0.95 })
    const shell = new THREE.MeshStandardMaterial({ color: '#6b7a8b', metalness: 0.75, roughness: 0.42, side: THREE.DoubleSide })
    const cyan = new THREE.MeshStandardMaterial({ color: C.cyan, emissive: C.cyan, emissiveIntensity: 1.2, metalness: 0.2, roughness: 0.3 })
    const beacon = new THREE.MeshStandardMaterial({ color: C.cyan, emissive: C.cyan, emissiveIntensity: 1, transparent: true, opacity: 0.9 })
    const lock = new THREE.MeshStandardMaterial({ color: C.cyan, emissive: C.cyan, emissiveIntensity: 0, metalness: 0.6, roughness: 0.3 })
    const bayRing = new THREE.MeshStandardMaterial({ color: '#566272', emissive: '#000000', emissiveIntensity: 0, metalness: 0.9, roughness: 0.4 })
    const medical = new THREE.MeshStandardMaterial({ color: C.green, emissive: C.green, emissiveIntensity: 0.35, metalness: 0.3, roughness: 0.45 })
    const gripper = new THREE.MeshStandardMaterial({ color: C.amber, emissive: C.amber, emissiveIntensity: 0.3, metalness: 0.4, roughness: 0.45 })
    const white = new THREE.MeshStandardMaterial({ color: '#f8fafc', emissive: '#f8fafc', emissiveIntensity: 0.4 })
    return { titanium, darkTitanium, joint, rubber, shell, cyan, beacon, lock, bayRing, medical, gripper, white }
  }, [])

  useFrame(({ clock }, dtRaw) => {
    const dt = Math.min(dtRaw, 0.05)
    const s = stateRef.current
    const r = s.robot
    const a = anim.current
    const o = outer.current
    if (!o || !rig.current || !roll.current) return

    if (!a.init) {
      o.position.set(r.position.x, 0, r.position.z)
      a.heading = -r.position.heading
      a.init = true
    }

    // ---- smooth world pose ----
    const k = 1 - Math.exp(-14 * dt)
    const px = o.position.x
    const pz = o.position.z
    o.position.x += (r.position.x - px) * k
    o.position.z += (r.position.z - pz) * k
    a.heading += (-r.position.heading - a.heading) * k
    o.rotation.y = a.heading
    const dx = o.position.x - px
    const dz = o.position.z - pz
    const speed = Math.hypot(dx, dz) / Math.max(dt, 1e-4)
    const h = r.position.heading
    const forwardDelta = dx * Math.sin(h) - dz * Math.cos(h)
    const lateralDelta = dx * Math.cos(h) + dz * Math.sin(h)

    const mode = r.operatingMode
    const hexapod = mode === 'CRAWLING' || mode === 'ADAPTIVE'
    const moving = speed > 0.12 && !r.stopped && hexapod

    // ---- gait ----
    a.adaptT = damp(a.adaptT, mode === 'ADAPTIVE' ? 1 : 0, 6, dt)
    a.amp = r.stopped ? 0 : damp(a.amp, moving ? 1 : 0, 10, dt)
    if (moving) a.phase += dt * (6 + speed * 3) * (forwardDelta < -1e-5 ? -1 : 1)

    const f = transformFactors(r.transformationProgress)
    const femurS = lerp(STAND.CRAWLING.femur, STAND.ADAPTIVE.femur, a.adaptT)
    const tibAbsS = lerp(STAND.CRAWLING.tibAbs, STAND.ADAPTIVE.tibAbs, a.adaptT)
    const yawScale = lerp(STAND.CRAWLING.yawScale, STAND.ADAPTIVE.yawScale, a.adaptT)

    // Chassis height keeps the standing feet on the ground, then rises to the sphere centre.
    const standY = PAD - (HIP_DY + FEMUR * Math.sin(femurS) + TIBIA * Math.sin(tibAbsS))
    const crouch = 0.03 * f.settle * (1 - f.legFold)
    rig.current.position.y = lerp(standY - crouch, SPHERE_R, f.rise)

    for (let i = 0; i < LEGS.length; i++) {
      const L = LEGS[i]
      const ph = a.phase + (L.group === 0 ? 0 : Math.PI)
      const swing = Math.sin(ph) * 0.3 * a.amp
      const lift = Math.max(0, Math.cos(ph)) * 0.4 * a.amp
      const yaw = BASE_YAW[L.row] * yawScale + swing
      const fem = femurS + lift
      const tibRel = tibAbsS - fem
      const c = coxa.current[i]
      const fe = femur.current[i]
      const ti = tibia.current[i]
      if (c) c.rotation.y = lerp(yaw, 0, f.legFold)
      if (fe) fe.rotation.z = lerp(fem, FOLDED_FEMUR, f.legFold)
      if (ti) ti.rotation.z = lerp(tibRel, FOLDED_TIBIA, f.jointStow)
    }

    // ---- shells and locks ----
    if (shells.current) shells.current.scale.setScalar(lerp(0.5, 1, f.shellClose))
    const open = SHELL_OPEN * (1 - f.shellClose)
    for (const hinge of hinges.current) if (hinge) hinge.rotation.z = -open
    if (lockRings.current) {
      lockRings.current.visible = f.lock > 0.001
      lockRings.current.scale.setScalar(lerp(1.08, 1, f.lock))
      lockRings.current.rotation.y = f.lock * (Math.PI / 3)
    }
    mats.lock.emissiveIntensity = f.lock * 2.4

    // ---- sphere roll ----
    if (mode === 'SPHERICAL' && !r.stopped) {
      a.rollX -= forwardDelta / SPHERE_R
      a.rollZ -= lateralDelta / SPHERE_R
    } else {
      a.rollX += (Math.round(a.rollX / (2 * Math.PI)) * 2 * Math.PI - a.rollX) * (1 - Math.exp(-8 * dt))
      a.rollZ += (Math.round(a.rollZ / (2 * Math.PI)) * 2 * Math.PI - a.rollZ) * (1 - Math.exp(-8 * dt))
    }
    roll.current.rotation.set(a.rollX, 0, a.rollZ)

    // ---- turret, beacon, status colour ----
    const t = clock.getElapsedTime()
    const status = r.stopped ? C.red : r.fault ? C.amber : C.cyan
    if (turret.current) turret.current.rotation.y += dt * (r.deployed && !r.stopped ? 0.9 : 0)
    mats.beacon.color.set(status)
    mats.beacon.emissive.set(status)
    mats.beacon.emissiveIntensity = 0.8 + 0.5 * Math.sin(t * 3)
    mats.cyan.color.set(status)
    mats.cyan.emissive.set(status)

    // ---- module bay ----
    const docked = s.moduleBay.docked
    mats.bayRing.emissive.set(docked === 'MEDICAL_POD' ? C.green : docked === 'DEBRIS_GRIPPER_POD' ? C.amber : '#000000')
    mats.bayRing.emissiveIntensity = docked === 'DETACHED' ? 0 : 1.2
    if (s.moduleBay.dockingAt !== a.lastDockAt) {
      a.lastDockAt = s.moduleBay.dockingAt
      a.podOffset = 0.6
    }
    a.podOffset *= Math.exp(-7 * dt)
    if (podGroup.current) podGroup.current.position.z = a.podOffset
    a.clawOpen = damp(a.clawOpen, r.gripperExtended ? 0.65 : 0.08, 8, dt)
    a.gripZ = damp(a.gripZ, r.gripperExtended ? 0.46 : 0.28, 6, dt)
    if (gripArm.current) gripArm.current.position.z = a.gripZ
    if (claws.current[0]) claws.current[0].rotation.y = a.clawOpen
    if (claws.current[1]) claws.current[1].rotation.y = -a.clawOpen
  })

  const pod = state.moduleBay.docked
  const modeLabel = state.robot.operatingMode

  return (
    <group ref={outer}>
      {/* soft contact shadow */}
      <mesh rotation={[-Math.PI / 2, 0, 0]} position={[0, 0.012, 0]}>
        <circleGeometry args={[0.85, 24]} />
        <meshBasicMaterial color="#000000" transparent opacity={0.35} depthWrite={false} />
      </mesh>

      <group ref={rig}>
        <group ref={roll}>
          {/* ── Central intelligence & power core ── */}
          <RoundedBox args={[0.5, 0.18, 0.64]} radius={0.05} smoothness={3} castShadow material={mats.darkTitanium} />
          <mesh position={[0, 0.095, 0.1]} material={mats.titanium}>
            <boxGeometry args={[0.38, 0.03, 0.34]} />
          </mesh>
          {[-0.17, 0.17].map(x => (
            <mesh key={x} position={[x, 0.115, -0.12]} material={mats.cyan}>
              <boxGeometry args={[0.03, 0.012, 0.22]} />
            </mesh>
          ))}
          {/* power core */}
          <mesh position={[0, 0.13, 0.18]} material={mats.cyan}>
            <sphereGeometry args={[0.055, 16, 12]} />
          </mesh>

          {/* sensor turret + beacon ring */}
          <group ref={turret} position={[0, 0.1, -0.12]}>
            <mesh position={[0, 0.05, 0]} material={mats.joint}>
              <cylinderGeometry args={[0.05, 0.065, 0.1, 16]} />
            </mesh>
            <mesh position={[0, 0.13, 0]} material={mats.cyan}>
              <sphereGeometry args={[0.085, 20, 14]} />
            </mesh>
            <mesh position={[0, 0.13, -0.075]} material={mats.darkTitanium}>
              <boxGeometry args={[0.05, 0.03, 0.03]} />
            </mesh>
            <pointLight color={C.cyan} intensity={0.6} distance={2.2} position={[0, 0.2, 0]} />
          </group>
          <mesh position={[0, 0.115, -0.12]} rotation={[Math.PI / 2, 0, 0]} material={mats.beacon}>
            <torusGeometry args={[0.13, 0.012, 8, 32]} />
          </mesh>

          {/* ── Magnetic module bay (rear, +Z) ── */}
          <group position={[0, -0.01, 0.34]}>
            <mesh material={mats.titanium}>
              <boxGeometry args={[0.36, 0.14, 0.06]} />
            </mesh>
            <mesh position={[0, 0, 0.035]} rotation={[Math.PI / 2, 0, 0]} material={mats.bayRing}>
              <torusGeometry args={[0.075, 0.014, 8, 24]} />
            </mesh>
            {[-0.12, 0.12].map(x => (
              <mesh key={x} position={[x, 0, 0.035]} rotation={[Math.PI / 2, 0, 0]} material={mats.bayRing}>
                <cylinderGeometry args={[0.02, 0.02, 0.03, 12]} />
              </mesh>
            ))}
            <group ref={podGroup}>
              {pod === 'MEDICAL_POD' && (
                <group position={[0, 0, 0.2]}>
                  <mesh material={mats.medical} castShadow>
                    <boxGeometry args={[0.3, 0.2, 0.3]} />
                  </mesh>
                  <mesh position={[0, 0.106, 0]} material={mats.white}>
                    <boxGeometry args={[0.16, 0.012, 0.045]} />
                  </mesh>
                  <mesh position={[0, 0.106, 0]} material={mats.white}>
                    <boxGeometry args={[0.045, 0.012, 0.16]} />
                  </mesh>
                </group>
              )}
              {pod === 'DEBRIS_GRIPPER_POD' && (
                <group position={[0, 0, 0.17]}>
                  <mesh material={mats.gripper} castShadow>
                    <boxGeometry args={[0.28, 0.16, 0.22]} />
                  </mesh>
                  <group ref={gripArm} position={[0, 0, 0.28]}>
                    <mesh material={mats.joint}>
                      <boxGeometry args={[0.06, 0.06, 0.3]} />
                    </mesh>
                    <group position={[0, 0, 0.16]}>
                      <group ref={setRef(claws, 0)} position={[0.03, 0, 0]}>
                        <mesh position={[0.02, 0, 0.06]} material={mats.gripper}>
                          <boxGeometry args={[0.03, 0.06, 0.14]} />
                        </mesh>
                      </group>
                      <group ref={setRef(claws, 1)} position={[-0.03, 0, 0]}>
                        <mesh position={[-0.02, 0, 0.06]} material={mats.gripper}>
                          <boxGeometry args={[0.03, 0.06, 0.14]} />
                        </mesh>
                      </group>
                    </group>
                  </group>
                </group>
              )}
            </group>
          </group>

          {/* ── Six articulated legs ── */}
          {LEGS.map((L, i) => (
            <group key={i} position={[L.side * 0.21, HIP_DY, ROW_Z[L.row]]} scale={[L.side, 1, 1]}>
              <mesh material={mats.joint}>
                <cylinderGeometry args={[0.055, 0.055, 0.09, 14]} />
              </mesh>
              <group ref={setRef(coxa, i)}>
                <mesh position={[COXA / 2, 0, 0]} rotation={[0, 0, Math.PI / 2]} material={mats.titanium}>
                  <cylinderGeometry args={[0.032, 0.032, COXA, 10]} />
                </mesh>
                <group ref={setRef(femur, i)} position={[COXA, 0, 0]}>
                  <mesh rotation={[Math.PI / 2, 0, 0]} material={mats.joint}>
                    <cylinderGeometry args={[0.047, 0.047, 0.1, 14]} />
                  </mesh>
                  <mesh position={[FEMUR / 2, 0, 0]} material={mats.titanium} castShadow>
                    <boxGeometry args={[FEMUR, 0.06, 0.07]} />
                  </mesh>
                  <group ref={setRef(tibia, i)} position={[FEMUR, 0, 0]}>
                    <mesh rotation={[Math.PI / 2, 0, 0]} material={mats.joint}>
                      <cylinderGeometry args={[0.04, 0.04, 0.09, 14]} />
                    </mesh>
                    <mesh position={[TIBIA / 2, 0, 0]} material={mats.darkTitanium} castShadow>
                      <boxGeometry args={[TIBIA, 0.045, 0.055]} />
                    </mesh>
                    <mesh position={[TIBIA, 0, 0]} scale={[1, 0.8, 1]} material={mats.rubber}>
                      <sphereGeometry args={[0.055, 14, 10]} />
                    </mesh>
                  </group>
                </group>
              </group>
            </group>
          ))}

          {/* ── Six hinged curved armour shell panels ── */}
          <group ref={shells}>
            {Array.from({ length: 6 }).map((_, i) => (
              <group key={i} rotation={[0, (i * Math.PI) / 3, 0]}>
                <group ref={setRef(hinges, i)} position={HINGE}>
                  <mesh position={[-HINGE.x, -HINGE.y, 0]} material={mats.shell} castShadow>
                    <sphereGeometry
                      args={[SPHERE_R, 10, 16, -Math.PI / 6 + 0.02, Math.PI / 3 - 0.04, SHELL_THETA_START, SHELL_THETA_LEN]}
                    />
                  </mesh>
                </group>
              </group>
            ))}
          </group>

          {/* ── Emissive mechanical lock rings ── */}
          <group ref={lockRings} visible={false}>
            {[0.3, 0.5, 0.7].map(th => (
              <mesh
                key={th}
                position={[0, Math.cos(th * Math.PI) * SPHERE_R, 0]}
                rotation={[Math.PI / 2, 0, 0]}
                material={mats.lock}
              >
                <torusGeometry args={[Math.sin(th * Math.PI) * SPHERE_R * 1.012, 0.018, 8, 48]} />
              </mesh>
            ))}
          </group>
        </group>
      </group>

      <Html center distanceFactor={6} position={[0, 1.9, 0]} style={{ pointerEvents: 'none' }}>
        <div
          style={{
            color: state.robot.stopped ? C.red : C.cyan,
            fontSize: 10,
            fontWeight: 700,
            background: '#0B1117cc',
            padding: '2px 6px',
            borderRadius: 4,
            whiteSpace: 'nowrap',
            border: '1px solid #263342',
          }}
        >
          RUBBLE-X · {modeLabel} · SIM
        </div>
      </Html>
    </group>
  )
}
