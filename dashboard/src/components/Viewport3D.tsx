// 3D rubble scene for "Collapsed Apartment Block" (60 m x 60 m). The robot rig follows QNX telemetry only.
// Adapted from rubble-x RescueViewport3D. All geometry is SIMULATED.
import { useMemo, useRef } from 'react'
import { Canvas, useFrame } from '@react-three/fiber'
import { Html, OrbitControls } from '@react-three/drei'
import * as THREE from 'three'
import RobotMesh, { type RobotView } from './RobotMesh.tsx'
import { OBSTACLES, SECTORS, dist2d } from '../../../simulator/src/core/scenario.ts'
import type { DashboardState } from '../lib/types.ts'

const SECTOR_COLOR: Record<string, string> = {
  UNSEARCHED: '#1b2633', ACTIVE_SEARCH: '#10436a', HAZARD_BLOCKED: '#5a1f1f', CLEARED: '#143d2e',
}

function Sectors({ states }: { states: Record<string, string> }) {
  return (
    <>
      {SECTORS.map(s => {
        const w = s.x[1] - s.x[0], d = s.z[1] - s.z[0]
        const cx = (s.x[0] + s.x[1]) / 2, cz = (s.z[0] + s.z[1]) / 2
        return (
          <group key={s.id} position={[cx, 0.01, cz]}>
            <mesh rotation={[-Math.PI / 2, 0, 0]} receiveShadow>
              <planeGeometry args={[w - 0.2, d - 0.2]} />
              <meshStandardMaterial color={SECTOR_COLOR[states[s.id] ?? s.initialState]} roughness={1} />
            </mesh>
            <Html center position={[0, 0.2, 0]} style={{ pointerEvents: 'none' }}>
              <span style={{ color: '#94A3B8', fontSize: 11, fontWeight: 700, opacity: 0.8 }}>{s.id}</span>
            </Html>
          </group>
        )
      })}
    </>
  )
}

function Rubble({ id, x, z, r, cleared }: { id: string; x: number; z: number; r: number; cleared: boolean }) {
  const pieces = useMemo(() => {
    let seed = [...id].reduce((a, c) => a + c.charCodeAt(0), 7)
    const rnd = (): number => { seed = (seed * 16807) % 2147483647; return seed / 2147483647 }
    return Array.from({ length: 9 }, () => ({
      p: [(rnd() - 0.5) * r * 1.6, 0.15 + rnd() * 0.5, (rnd() - 0.5) * r * 1.6] as [number, number, number],
      s: [0.4 + rnd() * 0.9, 0.3 + rnd() * 0.7, 0.4 + rnd() * 0.9] as [number, number, number],
      ry: rnd() * Math.PI,
    }))
  }, [id, r])
  if (cleared) return null
  return (
    <group position={[x, 0, z]}>
      {pieces.map((q, i) => (
        <mesh key={i} position={q.p} rotation={[0.1 * i, q.ry, 0.05 * i]} castShadow receiveShadow>
          <boxGeometry args={q.s} />
          <meshStandardMaterial color={i % 3 ? '#6b665f' : '#857d72'} roughness={0.95} />
        </mesh>
      ))}
    </group>
  )
}

/** Collapsed slab over the void that holds Survivor 1. Clearance is 0.8 m. */
function Slab({ x, z }: { x: number; z: number }) {
  return (
    <group position={[x, 0, z]} rotation={[0, 0.3, 0.04]}>
      <mesh position={[0, 1.15, 0]} castShadow receiveShadow>
        <boxGeometry args={[7, 0.7, 5]} />
        <meshStandardMaterial color="#7b7468" roughness={0.9} />
      </mesh>
      {[[-3, -2], [3, -2], [-3, 2], [3, 2]].map(([px, pz], i) => (
        <mesh key={i} position={[px, 0.4, pz]} castShadow>
          <boxGeometry args={[0.6, 0.8, 0.6]} />
          <meshStandardMaterial color="#5f5a52" roughness={1} />
        </mesh>
      ))}
    </group>
  )
}

function Wall({ x, z }: { x: number; z: number }) {
  return (
    <group position={[x, 0, z]}>
      <mesh position={[0, 3, 0]} rotation={[0, 0, 0.12]} castShadow>
        <boxGeometry args={[1, 6, 5]} />
        <meshStandardMaterial color="#8d8478" roughness={0.9} />
      </mesh>
      <mesh rotation={[-Math.PI / 2, 0, 0]} position={[0, 0.05, 0]}>
        <ringGeometry args={[6.5, 7, 48]} />
        <meshBasicMaterial color="#F59E0B" transparent opacity={0.6} />
      </mesh>
    </group>
  )
}

function Aftershock({ active }: { active: boolean }) {
  const ref = useRef<THREE.Mesh>(null)
  useFrame(({ clock }) => {
    if (!ref.current) return
    ref.current.visible = active
    const k = 1 + 0.08 * Math.sin(clock.getElapsedTime() * 8)
    ref.current.scale.set(k, k, k)
  })
  return (
    <mesh ref={ref} rotation={[-Math.PI / 2, 0, 0]} position={[0, 0.08, 0]} visible={false}>
      <ringGeometry args={[13.5, 14.2, 64]} />
      <meshBasicMaterial color="#EF4444" transparent opacity={0.7} />
    </mesh>
  )
}

function Beacon({ x, z, label }: { x: number; z: number; label: string }) {
  return (
    <group position={[x, 0, z]}>
      <mesh position={[0, 1.2, 0]}>
        <cylinderGeometry args={[0.08, 0.08, 2.4, 8]} />
        <meshStandardMaterial color="#10B981" emissive="#10B981" emissiveIntensity={1.4} />
      </mesh>
      <mesh rotation={[-Math.PI / 2, 0, 0]} position={[0, 0.06, 0]}>
        <ringGeometry args={[0.9, 1.1, 32]} />
        <meshBasicMaterial color="#10B981" />
      </mesh>
      <Html center position={[0, 2.8, 0]} style={{ pointerEvents: 'none' }}>
        <span style={{ color: '#10B981', fontSize: 10, fontWeight: 700, background: '#0B1117cc', padding: '1px 5px', borderRadius: 4, border: '1px solid #263342', whiteSpace: 'nowrap' }}>{label}</span>
      </Html>
    </group>
  )
}

function CameraRig({ x, z }: { x: number; z: number }) {
  const controls = useRef<any>(null)
  useFrame((_, dt) => {
    const c = controls.current
    if (!c) return
    const k = 1 - Math.exp(-3 * Math.min(dt, 0.1))
    const dx = (x - c.target.x) * k, dz = (z - c.target.z) * k
    c.target.x += dx; c.target.z += dz
    c.object.position.x += dx; c.object.position.z += dz
  })
  return <OrbitControls ref={controls} enablePan={false} minDistance={5} maxDistance={55} maxPolarAngle={Math.PI / 2.1} />
}

export default function Viewport3D({ state }: { state: DashboardState }) {
  const t = state.telemetry
  const stopped = !!t && (t.controller.state === 'ESTOP' || t.controller.state === 'SAFE_STOP')
  const near = (p: readonly number[], m: number): boolean => !!t && dist2d([t.pose.x, 0, t.pose.z], p) < m
  const docked: RobotView['docked'] =
    state.incidents.some(i => near(i.position, 3) && !state.aidDelivered.includes(i.incidentId)) ? 'MEDICAL_POD'
      : !state.cleared.includes('D-02') && near([16, 0, 4], 4) ? 'DEBRIS_GRIPPER_POD' : 'DETACHED'
  const view: RobotView = {
    x: t?.pose.x ?? 0, z: t?.pose.z ?? 0, heading: t?.pose.heading ?? 0,
    mode: t?.operatingMode ?? 'CRAWLING', progress: t?.transformationProgress ?? 0,
    stopped, faulted: t?.fault === 'COMMS_LOSS', deployed: t?.controller.state === 'RUNNING',
    gripperExtended: docked === 'DEBRIS_GRIPPER_POD', docked, dockingAt: null,
  }
  const sectorStates = useMemo(() => {
    const m: Record<string, string> = {}
    for (const s of state.ops?.sectors ?? []) m[s.id] = s.state
    return m
  }, [state.ops])
  return (
    <Canvas shadows camera={{ position: [10, 14, 14], fov: 50 }} gl={{ antialias: true }} data-testid="viewport3d">
      <color attach="background" args={['#0B1117']} />
      <fog attach="fog" args={['#0B1117', 40, 110]} />
      <ambientLight intensity={0.55} />
      <directionalLight position={[20, 30, 10]} intensity={1.1} castShadow shadow-mapSize={[1024, 1024]}
        shadow-camera-left={-35} shadow-camera-right={35} shadow-camera-top={35} shadow-camera-bottom={-35} />
      <mesh rotation={[-Math.PI / 2, 0, 0]} receiveShadow>
        <planeGeometry args={[60, 60]} />
        <meshStandardMaterial color="#12181f" roughness={1} />
      </mesh>
      <Sectors states={sectorStates} />
      <gridHelper args={[60, 12, '#263342', '#1a2430']} position={[0, 0.03, 0]} />
      {OBSTACLES.map(o =>
        o.id === 'slab-b2' ? <Slab key={o.id} x={o.center[0]} z={o.center[2]} />
          : o.id === 'wall-h01' ? <Wall key={o.id} x={o.center[0]} z={o.center[2]} />
            : <Rubble key={o.id} id={o.id} x={o.center[0]} z={o.center[2]} r={o.radius} cleared={state.cleared.includes(o.id)} />,
      )}
      <Aftershock active={state.hazards.aftershock} />
      {state.incidents.map(i => <Beacon key={i.incidentId} x={i.position[0]} z={i.position[2]} label={`${i.incidentId} · ${i.confidence}%`} />)}
      {state.autopilot && (
        <mesh position={[state.autopilot.target[0], 0.08, state.autopilot.target[2]]} rotation={[-Math.PI / 2, 0, 0]}>
          <ringGeometry args={[0.35, 0.5, 24]} />
          <meshBasicMaterial color="#38BDF8" />
        </mesh>
      )}
      {t && <RobotMesh view={view} />}
      <CameraRig x={view.x} z={view.z} />
    </Canvas>
  )
}
