'use client';

import { Canvas, useFrame } from '@react-three/fiber';
import { useReducedMotion } from 'motion/react';
import { createContext, type ReactNode, useContext, useEffect, useMemo, useRef } from 'react';
import * as THREE from 'three';

import { PALETTE } from './tokens';

/**
 * The hero's live 3D dining room (REST-100), in React Three Fiber: 15 tables with floor halos in
 * their status colour, status pills, pendant lights, a bar, and the "AI pick" beam over T7, which
 * flips from Needs cleaning to Available every 9 s. The camera drifts and leans toward the pointer.
 *
 * The approved design ran three r128 with legacy lighting. To keep that look on modern three the
 * canvas runs in `legacy` colour mode (hex colours treated as linear, as r128 did) with `flat`
 * (no tone mapping), and light intensities are scaled by `LEGACY` (point lights also by
 * `POINT_FALLOFF` for their physical inverse-square decay).
 */

const LEGACY = Math.PI;
const POINT_FALLOFF = 2.4;
const pointIntensity = (i: number) => i * LEGACY * POINT_FALLOFF;

const COL = { A: 0x22c55e, O: 0x64748b, R: 0x3b82f6, C: 0xef4444 } as const;
const LBL = { A: 'Available', O: 'Occupied', R: 'Reserved', C: 'Needs cleaning' } as const;
type Status = keyof typeof COL;
type TableType = 'r2' | 'r4' | 'q6' | 'booth';
type Vec3 = [number, number, number];

/** [label, x, z, type, status, seated guests] */
const TABLES: readonly [string, number, number, TableType, Status, number][] = [
  ['T1', -7, -3.5, 'r4', 'O', 3],
  ['T2', -3, -3.5, 'r2', 'A', 0],
  ['T3', 1, -3.5, 'r4', 'O', 4],
  ['T4', 5.5, -3.5, 'q6', 'O', 5],
  ['T5', -7, 1, 'r2', 'R', 0],
  ['T6', -3, 1, 'r4', 'O', 2],
  ['T7', 1, 1, 'r4', 'C', 0],
  ['T8', 5.5, 1.2, 'q6', 'R', 0],
  ['T9', -7, 5.5, 'r4', 'A', 0],
  ['T10', -3, 5.5, 'r2', 'O', 2],
  ['T11', 1.5, 5.5, 'q6', 'R', 0],
  ['T12', 6, 5.5, 'r4', 'A', 0],
  ['T13', -5, -9.4, 'booth', 'O', 3],
  ['T14', 0.5, -9.4, 'booth', 'A', 0],
  ['T15', 13, -2, 'r4', 'O', 2],
];
const WARM_PENDANTS = new Set(['T3', 'T6', 'T7', 'T11', 'T13']);

// ------------------------------------------------------------------ shared kit
function canvasTexture(w: number, h: number, draw: (g: CanvasRenderingContext2D) => void) {
  const c = document.createElement('canvas');
  c.width = w;
  c.height = h;
  const g = c.getContext('2d');
  if (g) draw(g);
  const t = new THREE.CanvasTexture(c);
  t.colorSpace = THREE.SRGBColorSpace;
  return t;
}

function createKit() {
  const M = (c: THREE.ColorRepresentation, o: THREE.MeshStandardMaterialParameters = {}) =>
    new THREE.MeshStandardMaterial({ color: c, roughness: 0.7, metalness: 0.05, ...o });
  const wall = M(0x141414, { roughness: 0.95 });
  wall.color.set(PALETTE.c1).lerp(new THREE.Color(0x1a1a1a), 0.55);
  const mat = {
    wall,
    wood: M(0x2a2522, { roughness: 0.6 }),
    dark: M(0x1c1c1c, { roughness: 0.5, metalness: 0.2 }),
    metal: M(0x3f3f46, { roughness: 0.35, metalness: 0.7 }),
    cloth: M(0xe5e5e5, { roughness: 0.85 }),
    chair: M(0x262626, { roughness: 0.6 }),
    seat: M(0x3a3a3a, { roughness: 0.9 }),
    plate: M(0xfafafa, { roughness: 0.3 }),
    glass: new THREE.MeshStandardMaterial({
      color: 0xffffff,
      roughness: 0.05,
      metalness: 0,
      transparent: true,
      opacity: 0.35,
    }),
    guest: M(0x52525b, { roughness: 0.8 }),
    guest2: M(0x71717a, { roughness: 0.8 }),
    skin: M(0xa3a3a3, { roughness: 0.8 }),
    leaf: M(0x1f3a2c, { roughness: 0.9 }),
    shade: M(0x171717, { side: THREE.DoubleSide, metalness: 0.4, roughness: 0.4 }),
    bulb: new THREE.MeshBasicMaterial({ color: 0xfff3e0 }),
    white: new THREE.MeshBasicMaterial({ color: 0xfafafa }),
    bottles: [0xd4d4d4, 0x737373, 0xa3a3a3, 0xe5e5e5, 0x525252].map(
      (c) =>
        new THREE.MeshStandardMaterial({
          color: c,
          roughness: 0.15,
          metalness: 0.1,
          transparent: true,
          opacity: 0.85,
        }),
    ),
  };
  const geo = {
    seat: new THREE.BoxGeometry(0.46, 0.06, 0.46),
    back: new THREE.BoxGeometry(0.46, 0.5, 0.05),
    leg: new THREE.BoxGeometry(0.04, 0.45, 0.04),
    plate: new THREE.CylinderGeometry(0.15, 0.13, 0.02, 24),
    glass: new THREE.CylinderGeometry(0.045, 0.035, 0.16, 12),
    body: new THREE.CylinderGeometry(0.17, 0.2, 0.55, 12),
    head: new THREE.SphereGeometry(0.14, 16, 12),
    cord: new THREE.CylinderGeometry(0.008, 0.008, 2.2, 4),
    shade: new THREE.ConeGeometry(0.34, 0.32, 24, 1, true),
    bulb: new THREE.SphereGeometry(0.09, 12, 10),
    tableLeg: new THREE.BoxGeometry(0.06, 0.73, 0.06),
    pot: new THREE.CylinderGeometry(0.4, 0.32, 0.8, 16),
    leaf: new THREE.IcosahedronGeometry(0.42, 0),
    neck: new THREE.CylinderGeometry(0.025, 0.04, 0.12, 8),
  };
  const glowTex = canvasTexture(128, 128, (g) => {
    const gr = g.createRadialGradient(64, 64, 0, 64, 64, 64);
    gr.addColorStop(0, 'rgba(255,255,255,1)');
    gr.addColorStop(0.25, 'rgba(255,255,255,.35)');
    gr.addColorStop(1, 'rgba(255,255,255,0)');
    g.fillStyle = gr;
    g.fillRect(0, 0, 128, 128);
  });
  const dispose = () => {
    Object.values(geo).forEach((g) => g.dispose());
    Object.values(mat)
      .flat()
      .forEach((m) => m.dispose());
    glowTex.dispose();
  };
  return { mat, geo, glowTex, dispose };
}

type Kit = ReturnType<typeof createKit>;
const KitContext = createContext<Kit | null>(null);
const ReduceContext = createContext(false);

function useKit(): Kit {
  const kit = useContext(KitContext);
  if (!kit) throw new Error('useKit outside <RestaurantScene>');
  return kit;
}

/** Elapsed seconds, frozen at 5 s for reduced motion (a pleasant still frame). */
function useTime() {
  const reduce = useContext(ReduceContext);
  return (clock: THREE.Clock) => (reduce ? 5 : clock.elapsedTime);
}

/** A mesh that casts and receives shadows unless `flat`. */
function Part({
  geo,
  mat,
  p,
  r,
  flat,
  children,
}: {
  geo?: THREE.BufferGeometry;
  mat: THREE.Material;
  p: Vec3;
  r?: Vec3;
  flat?: boolean;
  children?: ReactNode;
}) {
  return (
    <mesh
      geometry={geo}
      material={mat}
      position={p}
      rotation={r}
      castShadow={!flat}
      receiveShadow={!flat}
    >
      {children}
    </mesh>
  );
}

// ------------------------------------------------------------------ room
function Floor() {
  const map = useMemo(() => {
    const t = canvasTexture(512, 512, (g) => {
      g.fillStyle = '#141414';
      g.fillRect(0, 0, 512, 512);
      for (let y = 0; y < 512; y += 32) {
        for (let x = -((y / 32) % 2) * 96; x < 512; x += 192) {
          const v = 22 + Math.floor(Math.random() * 10);
          g.fillStyle = `rgb(${v + 2},${v},${v - 1})`;
          g.fillRect(x + 1, y + 1, 190, 30);
        }
      }
    });
    t.wrapS = t.wrapT = THREE.RepeatWrapping;
    t.repeat.set(9, 7);
    return t;
  }, []);
  return (
    <mesh rotation={[-Math.PI / 2, 0, 0]} receiveShadow>
      <planeGeometry args={[56, 40]} />
      <meshStandardMaterial map={map} roughness={0.75} metalness={0.05} />
    </mesh>
  );
}

function Room() {
  const { mat } = useKit();
  const strips = useMemo(() => Array.from({ length: 13 }, (_, i) => -18 + i * 3), []);
  const windows = [-8, -3.5, 1, 5.5];
  return (
    <group>
      <Part mat={mat.wall} p={[0, 2.75, -11.5]} flat>
        <boxGeometry args={[40, 5.5, 0.3]} />
      </Part>
      <Part mat={mat.wall} p={[-18, 2.75, -0.5]} flat>
        <boxGeometry args={[0.3, 5.5, 24]} />
      </Part>
      {strips.map((x) => (
        <Part key={x} mat={mat.dark} p={[x, 2.75, -11.33]} flat>
          <boxGeometry args={[0.06, 5.5, 0.05]} />
        </Part>
      ))}
      {/* kitchen pass window (warm light) */}
      <mesh position={[9, 2.4, -11.33]}>
        <planeGeometry args={[5, 1.3]} />
        <meshBasicMaterial color={0xf5ece0} />
      </mesh>
      <Part mat={mat.metal} p={[9, 1.72, -11.1]}>
        <boxGeometry args={[5.4, 0.12, 0.6]} />
      </Part>
      <pointLight
        color={0xffe8c8}
        intensity={pointIntensity(1.2)}
        distance={9}
        decay={2}
        position={[9, 2.4, -10]}
      />
      {/* side-wall windows (night city glow) */}
      {windows.map((z) => (
        <group key={z}>
          <mesh position={[-17.83, 2.7, z]} rotation={[0, Math.PI / 2, 0]}>
            <planeGeometry args={[3.2, 3]} />
            <meshBasicMaterial color={0x1e293b} />
          </mesh>
          <Part mat={mat.dark} p={[-17.8, 2.7, z]} flat>
            <boxGeometry args={[0.1, 3.2, 0.12]} />
          </Part>
        </group>
      ))}
    </group>
  );
}

function Bar() {
  const { mat, geo } = useKit();
  const bottles = useMemo(() => {
    const out: { h: number; m: THREE.Material; y: number; z: number }[] = [];
    for (let s = 0; s < 3; s++) {
      for (let z = -3.6; z <= 3.6; z += 0.42) {
        out.push({
          h: 0.32 + Math.random() * 0.18,
          m: mat.bottles[Math.floor(Math.random() * mat.bottles.length)] ?? mat.glass,
          y: 1.63 + s * 0.7,
          z,
        });
      }
    }
    return out;
  }, [mat]);
  const stools = [-3, -1.5, 0, 1.5, 3];
  return (
    <group position={[-13.5, 0, -6]}>
      <Part mat={mat.dark} p={[0, 0.55, 0]}>
        <boxGeometry args={[1.4, 1.1, 8]} />
      </Part>
      <Part mat={mat.wood} p={[0, 1.14, 0]}>
        <boxGeometry args={[1.7, 0.08, 8.3]} />
      </Part>
      <mesh position={[0.72, 0.15, 0]} material={mat.white}>
        <boxGeometry args={[0.04, 0.04, 8]} />
      </mesh>
      {stools.map((z) => (
        <group key={z}>
          <Part mat={mat.seat} p={[1.4, 0.8, z]}>
            <cylinderGeometry args={[0.28, 0.28, 0.08, 20]} />
          </Part>
          <Part mat={mat.metal} p={[1.4, 0.4, z]}>
            <cylinderGeometry args={[0.04, 0.04, 0.8, 8]} />
          </Part>
          <Part mat={mat.metal} p={[1.4, 0.3, z]} r={[Math.PI / 2, 0, 0]}>
            <torusGeometry args={[0.2, 0.02, 6, 20]} />
          </Part>
        </group>
      ))}
      {[0, 1, 2].map((s) => (
        <Part key={s} mat={mat.wood} p={[-3.8, 1.6 + s * 0.7, 0]} flat>
          <boxGeometry args={[0.5, 0.05, 8]} />
        </Part>
      ))}
      <mesh position={[-4.3, 2.3, 0]} rotation={[0, Math.PI / 2, 0]}>
        <planeGeometry args={[7.6, 2.4]} />
        <meshBasicMaterial color={0x262626} />
      </mesh>
      {bottles.map((b, i) => (
        <group key={i}>
          <Part mat={b.m} p={[-3.8, b.y + b.h / 2, b.z]} flat>
            <cylinderGeometry args={[0.07, 0.07, b.h, 10]} />
          </Part>
          <Part geo={geo.neck} mat={b.m} p={[-3.8, b.y + b.h + 0.06, b.z]} flat />
        </group>
      ))}
      <pointLight
        color={0xfff1dc}
        intensity={pointIntensity(0.9)}
        distance={8}
        decay={2}
        position={[-0.5, 3, 0]}
      />
    </group>
  );
}

function Plant({ x, z, s }: { x: number; z: number; s: number }) {
  const { mat, geo } = useKit();
  return (
    <group position={[x, 0, z]} scale={s}>
      <Part geo={geo.pot} mat={mat.dark} p={[0, 0.4, 0]} />
      {Array.from({ length: 6 }, (_, l) => (
        <Part
          key={l}
          geo={geo.leaf}
          mat={mat.leaf}
          p={[Math.cos(l) * 0.28, 1.05 + (l % 3) * 0.28, Math.sin(l * 1.7) * 0.28]}
        />
      ))}
    </group>
  );
}

function HostStand() {
  const { mat } = useKit();
  return (
    <group position={[13, 0, 8.5]}>
      <Part mat={mat.dark} p={[0, 0.58, 0]}>
        <boxGeometry args={[1.2, 1.15, 0.6]} />
      </Part>
      <Part mat={mat.wood} p={[0, 1.18, 0]}>
        <boxGeometry args={[1.3, 0.05, 0.7]} />
      </Part>
      <mesh position={[0, 1.22, 0]} rotation={[-0.4, 0, 0]} material={mat.white}>
        <boxGeometry args={[0.5, 0.02, 0.35]} />
      </mesh>
    </group>
  );
}

// ------------------------------------------------------------------ tables
const hex = (n: number) => `#${`000000${n.toString(16)}`.slice(-6)}`;

function drawPill(g: CanvasRenderingContext2D, text: string, col: number) {
  const rr = 56;
  const w = 500;
  const h = 112;
  const x = 6;
  const y = 8;
  g.clearRect(0, 0, 512, 128);
  g.beginPath();
  g.moveTo(x + rr, y);
  g.lineTo(x + w - rr, y);
  g.arc(x + w - rr, y + rr, rr, -Math.PI / 2, Math.PI / 2);
  g.lineTo(x + rr, y + h);
  g.arc(x + rr, y + rr, rr, Math.PI / 2, Math.PI * 1.5);
  g.closePath();
  g.fillStyle = 'rgba(10,10,10,0.86)';
  g.fill();
  g.lineWidth = 3;
  g.strokeStyle = 'rgba(255,255,255,0.18)';
  g.stroke();
  g.beginPath();
  g.arc(66, 64, 16, 0, Math.PI * 2);
  g.fillStyle = hex(col);
  g.fill();
  g.fillStyle = '#fafafa';
  g.font = '600 46px Inter, system-ui, sans-serif';
  g.textBaseline = 'middle';
  g.fillText(text, 100, 66);
}

/** Floating "T7 · Needs cleaning" label above a table; redrawn when `status` changes. */
function StatusPill({ label, status, y = 2.2 }: { label: string; status: Status; y?: number }) {
  const tex = useMemo(() => {
    const t = canvasTexture(512, 128, () => undefined);
    t.anisotropy = 4;
    return t;
  }, []);
  useEffect(() => {
    const g = (tex.image as HTMLCanvasElement).getContext('2d');
    if (!g) return;
    drawPill(g, `${label} · ${LBL[status]}`, COL[status]);
    tex.needsUpdate = true;
  }, [tex, label, status]);
  useEffect(() => () => tex.dispose(), [tex]);
  return (
    <sprite position={[0, y, 0]} scale={[2.5, 0.62, 1]} renderOrder={10}>
      <spriteMaterial map={tex} transparent depthWrite={false} />
    </sprite>
  );
}

function Chair({ p, rotY, seated }: { p: [number, number]; rotY: number; seated: boolean }) {
  const { mat, geo } = useKit();
  const guestMat = useMemo(() => (Math.random() > 0.5 ? mat.guest : mat.guest2), [mat]);
  const legs: [number, number][] = [
    [0.19, 0.19],
    [-0.19, 0.19],
    [0.19, -0.19],
    [-0.19, -0.19],
  ];
  return (
    <group position={[p[0], 0, p[1]]} rotation={[0, rotY, 0]}>
      <Part geo={geo.seat} mat={mat.chair} p={[0, 0.46, 0]} />
      <Part geo={geo.back} mat={mat.chair} p={[0, 0.74, -0.21]} />
      {legs.map(([x, z]) => (
        <Part key={`${x}${z}`} geo={geo.leg} mat={mat.metal} p={[x, 0.22, z]} />
      ))}
      {seated && (
        <>
          <Part geo={geo.body} mat={guestMat} p={[0, 0.78, -0.02]} />
          <Part geo={geo.head} mat={mat.skin} p={[0, 1.2, 0]} />
        </>
      )}
    </group>
  );
}

function Setting({ x, z }: { x: number; z: number }) {
  const { mat, geo } = useKit();
  return (
    <>
      <Part geo={geo.plate} mat={mat.plate} p={[x, 0.785, z]} />
      <Part geo={geo.glass} mat={mat.glass} p={[x + 0.18, 0.85, z - 0.12]} flat />
    </>
  );
}

function Pendant({ x, z, warm, index }: { x: number; z: number; warm: boolean; index: number }) {
  const { mat, geo, glowTex } = useKit();
  const glow = useRef<THREE.SpriteMaterial>(null);
  const time = useTime();
  useFrame(({ clock }) => {
    if (glow.current) glow.current.opacity = 0.5 + 0.06 * Math.sin(time(clock) * 7 + index * 1.3);
  });
  return (
    <group>
      <Part geo={geo.cord} mat={mat.dark} p={[x, 4.4, z]} flat />
      <Part geo={geo.shade} mat={mat.shade} p={[x, 3.2, z]} flat />
      <Part geo={geo.bulb} mat={mat.bulb} p={[x, 3.08, z]} flat />
      <sprite position={[x, 3.05, z]} scale={[1.5, 1.5, 1]}>
        <spriteMaterial
          ref={glow}
          map={glowTex}
          color={0xfff1dc}
          transparent
          opacity={0.55}
          blending={THREE.AdditiveBlending}
          depthWrite={false}
        />
      </sprite>
      {warm && (
        <pointLight
          color={0xffe9c9}
          intensity={pointIntensity(0.75)}
          distance={6.5}
          decay={2}
          position={[x, 2.9, z]}
        />
      )}
    </group>
  );
}

type Seat = [number, number, number, number, number]; // chairX, chairZ, rotY, plateX, plateZ

function seatsFor(type: TableType): Seat[] {
  if (type === 'r2' || type === 'r4') {
    const rad = type === 'r2' ? 0.55 : 0.78;
    const n = type === 'r2' ? 2 : 4;
    return Array.from({ length: n }, (_, k) => {
      const a = (k / n) * Math.PI * 2 + (n === 2 ? 0 : Math.PI / 4);
      return [
        Math.sin(a) * (rad + 0.45),
        Math.cos(a) * (rad + 0.45),
        a + Math.PI,
        Math.sin(a) * rad * 0.55,
        Math.cos(a) * rad * 0.55,
      ];
    });
  }
  if (type === 'q6') {
    return [-0.8, 0, 0.8].flatMap((x): Seat[] => [
      [x, 0.95, Math.PI, x, 0.3],
      [x, -0.95, 0, x, -0.3],
    ]);
  }
  return [
    [-0.5, 1.15, Math.PI, -0.45, 0.45],
    [0.5, 1.15, Math.PI, 0.45, 0.45],
  ];
}

function TableTop({ type, seated }: { type: TableType; seated: number }) {
  const { mat, geo } = useKit();
  if (type === 'r2' || type === 'r4') {
    const rad = type === 'r2' ? 0.55 : 0.78;
    return (
      <>
        <Part mat={mat.cloth} p={[0, 0.76, 0]}>
          <cylinderGeometry args={[rad, rad, 0.05, 32]} />
        </Part>
        <Part mat={mat.cloth} p={[0, 0.67, 0]}>
          <cylinderGeometry args={[rad + 0.01, rad - 0.05, 0.16, 32, 1, true]} />
        </Part>
        <Part mat={mat.metal} p={[0, 0.35, 0]}>
          <cylinderGeometry args={[0.06, 0.06, 0.7, 10]} />
        </Part>
        <Part mat={mat.metal} p={[0, 0.02, 0]}>
          <cylinderGeometry args={[0.32, 0.36, 0.04, 20]} />
        </Part>
      </>
    );
  }
  if (type === 'q6') {
    const legs: [number, number][] = [
      [1.1, 0.45],
      [-1.1, 0.45],
      [1.1, -0.45],
      [-1.1, -0.45],
    ];
    return (
      <>
        <Part mat={mat.wood} p={[0, 0.76, 0]}>
          <boxGeometry args={[2.5, 0.06, 1.1]} />
        </Part>
        <Part mat={mat.cloth} p={[0, 0.8, 0]} flat>
          <boxGeometry args={[2.3, 0.04, 0.5]} />
        </Part>
        {legs.map(([x, z]) => (
          <Part key={`${x}${z}`} geo={geo.tableLeg} mat={mat.metal} p={[x, 0.37, z]} />
        ))}
      </>
    );
  }
  // booth: table + banquette against the wall
  return (
    <>
      <Part mat={mat.wood} p={[0, 0.76, 0.2]}>
        <boxGeometry args={[1.8, 0.06, 0.9]} />
      </Part>
      <Part mat={mat.metal} p={[0, 0.36, 0.2]}>
        <cylinderGeometry args={[0.08, 0.08, 0.72, 10]} />
      </Part>
      <Part mat={mat.seat} p={[0, 0.23, -0.55]}>
        <boxGeometry args={[2.6, 0.45, 0.7]} />
      </Part>
      <Part mat={mat.seat} p={[0, 0.9, -0.95]}>
        <boxGeometry args={[2.6, 0.9, 0.22]} />
      </Part>
      {seated > 0 &&
        [0, 1].map((b) => (
          <group key={b}>
            <Part geo={geo.body} mat={mat.guest} p={[-0.5 + b, 0.72, -0.5]} />
            <Part geo={geo.head} mat={mat.skin} p={[-0.5 + b, 1.14, -0.48]} />
            <Part geo={geo.plate} mat={mat.plate} p={[-0.45 + b * 0.9, 0.8, 0]} />
          </group>
        ))}
    </>
  );
}

const RED = new THREE.Color(COL.C);
const GREEN = new THREE.Color(COL.A);

function Table({
  label,
  x,
  z,
  type,
  status,
  seated,
  index,
}: {
  label: string;
  x: number;
  z: number;
  type: TableType;
  status: Status;
  seated: number;
  index: number;
}) {
  const ring = useRef<THREE.MeshBasicMaterial>(null);
  const disc = useRef<THREE.MeshBasicMaterial>(null);
  const time = useTime();
  const phase = useMemo(() => Math.random() * 6.28, []);
  const isPick = label === 'T7';
  const seats = useMemo(() => seatsFor(type), [type]);
  const haloR = type === 'q6' ? 2.1 : type === 'booth' ? 1.7 : 1.6;

  useFrame(({ clock }) => {
    if (!ring.current || isPick) return;
    ring.current.opacity = 0.6 + 0.25 * Math.sin(time(clock) * 1.4 + phase);
  });

  return (
    <>
      <group position={[x, 0, z]}>
        <TableTop type={type} seated={seated} />
        {seats.map((s, i) => (
          <group key={i}>
            <Chair p={[s[0], s[1]]} rotY={s[2]} seated={i < seated && type !== 'booth'} />
            <Setting x={s[3]} z={s[4]} />
          </group>
        ))}
        {isPick ? (
          <AiPick haloR={haloR} />
        ) : (
          <>
            {/* floor halo in the table's status colour (the tile's strip, on the floor) */}
            <mesh rotation={[-Math.PI / 2, 0, 0]} position={[0, 0.02, 0]}>
              <ringGeometry args={[haloR - 0.06, haloR, 64]} />
              <meshBasicMaterial
                ref={ring}
                color={COL[status]}
                transparent
                opacity={0.85}
                blending={THREE.AdditiveBlending}
                depthWrite={false}
              />
            </mesh>
            <mesh rotation={[-Math.PI / 2, 0, 0]} position={[0, 0.015, 0]}>
              <circleGeometry args={[haloR, 64]} />
              <meshBasicMaterial
                ref={disc}
                color={COL[status]}
                transparent
                opacity={0.08}
                blending={THREE.AdditiveBlending}
                depthWrite={false}
              />
            </mesh>
            <StatusPill label={label} status={status} />
          </>
        )}
      </group>
      <Pendant
        x={x}
        z={z + (type === 'booth' ? 0.2 : 0)}
        warm={WARM_PENDANTS.has(label)}
        index={index}
      />
    </>
  );
}

/** T7, the AI's pick: halo fades red → green, its pill flips, a light beam pulses above it. */
function AiPick({ haloR }: { haloR: number }) {
  const ring = useRef<THREE.MeshBasicMaterial>(null);
  const disc = useRef<THREE.MeshBasicMaterial>(null);
  const pill = useRef<THREE.Group>(null);
  const beam = useRef<THREE.MeshBasicMaterial>(null);
  const statusRef = useRef<Status>('C');
  const pillTex = useMemo(() => {
    const t = canvasTexture(512, 128, (g) => drawPill(g, `T7 · ${LBL.C}`, COL.C));
    t.anisotropy = 4;
    return t;
  }, []);
  useEffect(() => () => pillTex.dispose(), [pillTex]);
  const accent = useMemo(
    () => new THREE.Color(PALETTE.c4).lerp(new THREE.Color(0xffffff), 0.45),
    [],
  );
  const tmp = useMemo(() => new THREE.Color(), []);
  const time = useTime();

  useFrame(({ clock }) => {
    const t = time(clock);
    const cyc = (t % 9) / 9;
    const k = Math.min(1, Math.max(0, (cyc - 0.4) / 0.08));
    tmp.copy(RED).lerp(GREEN, k);
    ring.current?.color.copy(tmp);
    if (disc.current) {
      disc.current.color.copy(tmp);
      disc.current.opacity = 0.14 + 0.08 * Math.sin(t * 3);
    }
    const next: Status = k > 0.5 ? 'A' : 'C';
    if (next !== statusRef.current) {
      const g = (pillTex.image as HTMLCanvasElement).getContext('2d');
      if (g) drawPill(g, `T7 · ${LBL[next]}`, COL[next]);
      pillTex.needsUpdate = true;
      statusRef.current = next;
    }
    if (pill.current) pill.current.position.y = 2.3 + Math.sin(t * 1.6) * 0.08;
    if (beam.current) beam.current.opacity = 0.05 + 0.04 * Math.sin(t * 2.2);
  });

  return (
    <>
      <mesh rotation={[-Math.PI / 2, 0, 0]} position={[0, 0.02, 0]}>
        <ringGeometry args={[haloR - 0.06, haloR, 64]} />
        <meshBasicMaterial
          ref={ring}
          color={COL.C}
          transparent
          opacity={0.85}
          blending={THREE.AdditiveBlending}
          depthWrite={false}
        />
      </mesh>
      <mesh rotation={[-Math.PI / 2, 0, 0]} position={[0, 0.015, 0]}>
        <circleGeometry args={[haloR, 64]} />
        <meshBasicMaterial
          ref={disc}
          color={COL.C}
          transparent
          opacity={0.14}
          blending={THREE.AdditiveBlending}
          depthWrite={false}
        />
      </mesh>
      <group ref={pill}>
        <sprite scale={[2.5, 0.62, 1]} renderOrder={10}>
          <spriteMaterial map={pillTex} transparent depthWrite={false} />
        </sprite>
      </group>
      <mesh position={[0, 3.5, 0]}>
        <cylinderGeometry args={[0.2, 1.5, 7, 32, 1, true]} />
        <meshBasicMaterial
          ref={beam}
          color={accent}
          transparent
          opacity={0.07}
          blending={THREE.AdditiveBlending}
          depthWrite={false}
          side={THREE.DoubleSide}
        />
      </mesh>
    </>
  );
}

/** Ring that sweeps out across the floor from T7 every 9 s. */
function ScanRing() {
  const mesh = useRef<THREE.Mesh>(null);
  const matRef = useRef<THREE.MeshBasicMaterial>(null);
  const accent = useMemo(
    () => new THREE.Color(PALETTE.c4).lerp(new THREE.Color(0xffffff), 0.45),
    [],
  );
  const time = useTime();
  useFrame(({ clock }) => {
    const cyc = (time(clock) % 9) / 9;
    const s = 0.5 + cyc * 24;
    mesh.current?.scale.set(s, s, 1);
    if (matRef.current) matRef.current.opacity = 0.5 * (1 - cyc);
  });
  return (
    <mesh ref={mesh} rotation={[-Math.PI / 2, 0, 0]} position={[1, 0.03, 1]}>
      <ringGeometry args={[0.97, 1, 128]} />
      <meshBasicMaterial
        ref={matRef}
        color={accent}
        transparent
        opacity={0}
        blending={THREE.AdditiveBlending}
        depthWrite={false}
        side={THREE.DoubleSide}
      />
    </mesh>
  );
}

/** Slow orbit plus a lean toward the pointer (window-wide, eased). */
function CameraRig() {
  const pointer = useRef({ x: 0, y: 0, tx: 0, ty: 0 });
  const time = useTime();
  useEffect(() => {
    const onMove = (e: PointerEvent) => {
      pointer.current.tx = (e.clientX / window.innerWidth) * 2 - 1;
      pointer.current.ty = (e.clientY / window.innerHeight) * 2 - 1;
    };
    window.addEventListener('pointermove', onMove, { passive: true });
    return () => window.removeEventListener('pointermove', onMove);
  }, []);
  useFrame(({ camera, clock }) => {
    const p = pointer.current;
    p.x += (p.tx - p.x) * 0.05;
    p.y += (p.ty - p.y) * 0.05;
    const ang = 0.6 + Math.sin(time(clock) * 0.06) * 0.3 + p.x * 0.15;
    camera.position.set(Math.sin(ang) * 31, 14.5 - p.y * 2, Math.cos(ang) * 31 + 2);
    camera.lookAt(0, 0.5, -0.5);
  });
  return null;
}

function Lights() {
  return (
    <>
      <hemisphereLight args={[0xffffff, 0x0a0a0a, 0.35 * LEGACY]} />
      <ambientLight intensity={0.12 * LEGACY} />
      <directionalLight
        color={0xfff6ea}
        intensity={0.55 * LEGACY}
        position={[10, 18, 10]}
        castShadow
        shadow-mapSize={[2048, 2048]}
        shadow-camera-left={-22}
        shadow-camera-right={22}
        shadow-camera-top={16}
        shadow-camera-bottom={-16}
        shadow-camera-near={1}
        shadow-camera-far={60}
        shadow-bias={-0.0008}
        shadow-radius={4}
      />
    </>
  );
}

function Scene({ reduce }: { reduce: boolean }) {
  const kit = useMemo(() => createKit(), []);
  useEffect(() => () => kit.dispose(), [kit]);
  return (
    <ReduceContext.Provider value={reduce}>
      <KitContext.Provider value={kit}>
        <fog attach="fog" args={[PALETTE.c1, 30, 62]} />
        <CameraRig />
        <Lights />
        <Floor />
        <Room />
        <Bar />
        <Plant x={15.5} z={-10.2} s={1.3} />
        <Plant x={-16.8} z={9} s={1.1} />
        <Plant x={3.5} z={-10.4} s={1} />
        <Plant x={16} z={8} s={1.2} />
        <HostStand />
        {TABLES.map(([label, x, z, type, status, seated], i) => (
          <Table
            key={label}
            label={label}
            x={x}
            z={z}
            type={type}
            status={status}
            seated={seated}
            index={i}
          />
        ))}
        <ScanRing />
      </KitContext.Provider>
    </ReduceContext.Provider>
  );
}

/** Calls `onReady` once, after the first frame has been drawn, so the stage fades in on pixels. */
function FirstFrame({ onReady }: { onReady: () => void }) {
  const done = useRef(false);
  useFrame(() => {
    if (done.current) return;
    done.current = true;
    // useFrame runs before that frame renders; wait one more browser frame so it is on screen.
    requestAnimationFrame(onReady);
  });
  return null;
}

export default function RestaurantScene({
  active,
  onReady,
}: {
  active: boolean;
  onReady?: () => void;
}) {
  const reduce = useReducedMotion() ?? false;

  // `legacy` switches three's colour management off globally; restore it when the hero unmounts.
  useEffect(
    () => () => {
      THREE.ColorManagement.enabled = true;
    },
    [],
  );

  return (
    <Canvas
      legacy
      flat
      dpr={[1, 2]}
      shadows={{ enabled: true, type: THREE.PCFShadowMap }}
      gl={{ antialias: true, alpha: true }}
      camera={{ fov: 32, near: 0.1, far: 200, position: [17.5, 14.5, 27.6] }}
      frameloop={reduce ? 'demand' : active ? 'always' : 'never'}
      onCreated={({ gl }) => gl.setClearColor(0x000000, 0)}
      fallback={null}
    >
      <Scene reduce={reduce} />
      {onReady && <FirstFrame onReady={onReady} />}
    </Canvas>
  );
}
