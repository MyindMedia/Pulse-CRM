"use client";

/* ---------------------------------------------------------------------------
   Pass 1: floating 3D extruded gold Pulse glyph for the sign-in hero.

   The glyph is extruded from OUTLINE_LOOPS in pulse-logo-data.ts (the same
   traced outline the SVG poster uses) at ~58% scale (SCALE = 2.40 / width),
   with a solid brushed metallic gold MeshPhysicalMaterial (NO glass, NO
   transmission, NO transparency) and NO circle behind it. Lighting is a
   procedural PMREM studio softbox environment (no HDR file) plus three
   directional lights; the key light casts a soft contact shadow onto a
   shadowMaterial catcher plane over the matte charcoal hero slab.

   frameloop="demand": frames are only requested while the one-time intro
   settle + pulse-line signal trace is running or the pose is still settling,
   plus on pointer-nudge invalidations from the parent. The rig pauses while
   the tab is hidden and disposes every geometry/material it created on
   unmount.
   --------------------------------------------------------------------------- */

import { useEffect, useMemo, useRef, type RefObject } from "react";
import { Canvas, useFrame, useThree } from "@react-three/fiber";
import {
  ACESFilmicToneMapping,
  CatmullRomCurve3,
  Color,
  DoubleSide,
  ExtrudeGeometry,
  Group,
  Mesh,
  MeshBasicMaterial,
  MeshPhysicalMaterial,
  MeshStandardMaterial,
  Plane,
  PlaneGeometry,
  PMREMGenerator,
  Scene,
  Shape,
  TubeGeometry,
  Vector3,
  type BufferGeometry,
  type ShadowMaterial,
  type Texture,
  type WebGLRenderer,
} from "three";
import {
  ARCS,
  LOGO_BOUNDS,
  LOGO_GOLD,
  OUTLINE_LOOPS,
  PULSE_POINTS,
} from "@/components/brand/pulse-logo-data";

export interface GlyphParallaxTarget {
  nx: number; // -1..1
  ny: number; // -1..1
  active: boolean;
}

interface PulseGlyphSceneProps {
  parallaxRef: RefObject<GlyphParallaxTarget>;
  resting: boolean;
  onReady?: () => void;
}

const CX = LOGO_BOUNDS.x + LOGO_BOUNDS.width / 2;
const CY = LOGO_BOUNDS.y + LOGO_BOUNDS.height / 2;
const SCALE = 2.40 / LOGO_BOUNDS.width;

/** Parse M/L/Z SVG path string from OUTLINE_LOOPS into a centered THREE.Shape. */
function parseLoopToShape(d: string): Shape {
  const shape = new Shape();
  const tokens = d.match(/[MLZ]|-?\d*\.?\d+/g) || [];
  let i = 0;
  let cmd = "";
  while (i < tokens.length) {
    const t = tokens[i];
    if (t === "M" || t === "L" || t === "Z") {
      cmd = t;
      i++;
      if (cmd === "Z") {
        shape.closePath();
      }
      continue;
    }
    const x = (parseFloat(tokens[i]) - CX) * SCALE;
    const y = -(parseFloat(tokens[i + 1]) - CY) * SCALE;
    i += 2;
    if (cmd === "M") {
      shape.moveTo(x, y);
      cmd = "L";
    } else {
      shape.lineTo(x, y);
    }
  }
  return shape;
}

/** Build lightweight procedural studio softbox environment map (no HDR file). */
function createStudioEnv(renderer: WebGLRenderer): Texture {
  const pmrem = new PMREMGenerator(renderer);
  pmrem.compileEquirectangularShader();

  const envScene = new Scene();
  envScene.background = new Color("#141418");

  // Upper-left warm-white key softbox
  const keyPanel = new Mesh(
    new PlaneGeometry(10, 7),
    new MeshBasicMaterial({ color: new Color("#fff6de").multiplyScalar(2.6), side: DoubleSide })
  );
  keyPanel.position.set(-7, 6.5, 6);
  keyPanel.lookAt(0, 0, 0);
  envScene.add(keyPanel);

  // Right-rear crisp gold-white rim strip
  const rimStrip = new Mesh(
    new PlaneGeometry(3.2, 10),
    new MeshBasicMaterial({ color: new Color("#ffe59a").multiplyScalar(2.2), side: DoubleSide })
  );
  rimStrip.position.set(8.5, 2.0, -3.5);
  rimStrip.lookAt(0, 0, 0);
  envScene.add(rimStrip);

  // Top-front subtle fill card
  const fillPanel = new Mesh(
    new PlaneGeometry(12, 3),
    new MeshBasicMaterial({ color: new Color("#c8ccd8").multiplyScalar(0.75), side: DoubleSide })
  );
  fillPanel.position.set(0, 8, 2);
  fillPanel.lookAt(0, 0, 0);
  envScene.add(fillPanel);

  // Lower subtle warm bounce card
  const bounce = new Mesh(
    new PlaneGeometry(10, 6),
    new MeshBasicMaterial({ color: new Color("#52441c").multiplyScalar(0.8), side: DoubleSide })
  );
  bounce.position.set(0, -6.5, 3);
  bounce.lookAt(0, 0, 0);
  envScene.add(bounce);

  const rt = pmrem.fromScene(envScene, 0.035);
  pmrem.dispose();
  return rt.texture;
}

/** Build the centerline TubeGeometry for the one-time signal trace (PULSE_POINTS + ARCS). */
function createSignalTraceGeometries(): BufferGeometry[] {
  const geos: BufferGeometry[] = [];
  // Main pulse polyline
  const pts = PULSE_POINTS.map(([px, py]) => new Vector3((px - CX) * SCALE, -(py - CY) * SCALE, 0.135));
  const curve = new CatmullRomCurve3(pts, false, "catmullrom", 0.08);
  geos.push(new TubeGeometry(curve, 64, 0.014, 8, false));

  // Three signal arcs
  for (const arc of ARCS) {
    const arcPts: Vector3[] = [];
    const steps = 20;
    for (let s = 0; s <= steps; s++) {
      const deg = arc.from + ((arc.to - arc.from) * s) / steps;
      const rad = (deg * Math.PI) / 180;
      const px = arc.cx + Math.cos(rad) * arc.r;
      const py = arc.cy + Math.sin(rad) * arc.r;
      arcPts.push(new Vector3((px - CX) * SCALE, -(py - CY) * SCALE, 0.135));
    }
    const arcCurve = new CatmullRomCurve3(arcPts);
    geos.push(new TubeGeometry(arcCurve, 24, 0.013, 8, false));
  }
  return geos;
}

// Resting architectural three-quarter pose so 3D extrusion depth & bevels read immediately
const REST_ROT_X = 0.095; // ~5.4 deg
const REST_ROT_Y = -0.175; // ~-10 deg
const REST_POS_Y = 0.04;

function GlyphRig({ parallaxRef, resting, onReady }: PulseGlyphSceneProps) {
  const groupRef = useRef<Group>(null);
  const traceGroupRef = useRef<Group>(null);
  const shadowMatRef = useRef<ShadowMaterial>(null);
  const { gl, scene, invalidate } = useThree();

  const threeRef = useRef({ gl, scene });
  useEffect(() => {
    threeRef.current = { gl, scene };
    const r = threeRef.current;
    r.gl.localClippingEnabled = true;
    const envTex = createStudioEnv(r.gl);
    r.scene.environment = envTex;
    invalidate();
    onReady?.();
    return () => {
      r.scene.environment = null;
      envTex.dispose();
    };
  }, [gl, scene, invalidate, onReady]);

  // Extruded 3D Pulse glyph geometry from OUTLINE_LOOPS
  const glyphGeo = useMemo(() => {
    const shapes = OUTLINE_LOOPS.map(parseLoopToShape);
    const geo = new ExtrudeGeometry(shapes, {
      depth: 0.17,
      bevelEnabled: true,
      bevelThickness: 0.032,
      bevelSize: 0.020,
      bevelSegments: 8,
      curveSegments: 16,
    });
    // Center along Z so rotation pivots cleanly through the slab center
    geo.translate(0, 0, -0.085);
    geo.computeVertexNormals();
    return geo;
  }, []);

  // Solid brushed metallic gold material (NO glass, NO transmission, NO transparency)
  const goldMaterial = useMemo(() => {
    return new MeshPhysicalMaterial({
      color: new Color(LOGO_GOLD),
      metalness: 0.46,
      roughness: 0.22,
      clearcoat: 0.32,
      clearcoatRoughness: 0.2,
      envMapIntensity: 1.45,
      transmission: 0,
      transparent: false,
      opacity: 1,
    });
  }, []);

  // One-time signal trace highlight filament along PULSE_POINTS + ARCS
  const traceGeos = useMemo(() => createSignalTraceGeometries(), []);
  const traceClipPlane = useMemo(() => new Plane(new Vector3(-1, 0, 0), -2.4), []);
  const traceTrailPlane = useMemo(() => new Plane(new Vector3(1, 0, 0), -2.4), []);
  const traceMaterial = useMemo(() => {
    return new MeshStandardMaterial({
      color: new Color("#fff7d1"),
      emissive: new Color("#fff0a8"),
      emissiveIntensity: 0.65,
      metalness: 0.3,
      roughness: 0.2,
      clippingPlanes: [traceClipPlane, traceTrailPlane],
      transparent: true,
      opacity: 0,
    });
  }, [traceClipPlane, traceTrailPlane]);

  useEffect(() => {
    return () => {
      glyphGeo.dispose();
      goldMaterial.dispose();
      traceGeos.forEach((g) => g.dispose());
      traceMaterial.dispose();
    };
  }, [gl, glyphGeo, goldMaterial, traceGeos, traceMaterial]);

  const traceRef = useRef({ clip: traceClipPlane, trail: traceTrailPlane, mat: traceMaterial });
  useEffect(() => {
    traceRef.current = { clip: traceClipPlane, trail: traceTrailPlane, mat: traceMaterial };
  }, [traceClipPlane, traceTrailPlane, traceMaterial]);

  // Animation state: one-time entrance + signal trace, then on-demand parallax only
  const animState = useRef({
    startTime: 0,
    introDone: false,
    curRotX: REST_ROT_X,
    curRotY: REST_ROT_Y,
    curPosX: 0,
    curPosY: REST_POS_Y,
    curPosZ: 0,
  });

  // Trigger invalidation when resting changes or pointer moves
  useEffect(() => {
    invalidate();
  }, [resting, invalidate]);

  // Listen for custom invalidation event from parent pointer move
  useEffect(() => {
    const onNudge = () => invalidate();
    window.addEventListener("pulse-glyph-nudge", onNudge);
    const onVis = () => {
      if (document.visibilityState === "visible") invalidate();
    };
    document.addEventListener("visibilitychange", onVis);
    return () => {
      window.removeEventListener("pulse-glyph-nudge", onNudge);
      document.removeEventListener("visibilitychange", onVis);
    };
  }, [invalidate]);

  useFrame((_, rawDelta) => {
    if (document.visibilityState === "hidden") return;
    const g = groupRef.current;
    if (!g) return;

    const now = performance.now();
    if (animState.current.startTime === 0) animState.current.startTime = now;
    const elapsedMs = now - animState.current.startTime;
    const dt = Math.min(rawDelta, 0.05);

    // 1. Start at architectural rest pose (no early v2 settle tilt); parallax only when !resting
    const isMobileNow = typeof window !== 'undefined' && window.innerWidth <= 860;
    const bootPlay = typeof document !== 'undefined' && document.documentElement.getAttribute('data-boot') === 'play';
    const p = parallaxRef.current;
    const parallaxActive = !resting && p.active;
    const targetRotY = parallaxActive ? REST_ROT_Y + p.nx * 0.16 : REST_ROT_Y;
    const targetRotX = parallaxActive ? REST_ROT_X - p.ny * 0.11 : REST_ROT_X;
    const targetPosX = parallaxActive ? -p.nx * 0.14 : 0;
    const targetPosY = parallaxActive ? REST_POS_Y + p.ny * 0.09 : REST_POS_Y;
    const targetPosZ = 0;
    const lambda = resting ? 9.5 : 8.0;
    const k = 1 - Math.exp(-lambda * Math.max(dt, 0.016));
    const s = animState.current;
    s.curRotX += (targetRotX - s.curRotX) * k;
    s.curRotY += (targetRotY - s.curRotY) * k;
    s.curPosX += (targetPosX - s.curPosX) * k;
    s.curPosY += (targetPosY - s.curPosY) * k;
    s.curPosZ += (targetPosZ - s.curPosZ) * k;
    // Contact shadow fades in only with the hero card (1300..1500ms desktop / 1080..1280ms mobile)
    const sh = shadowMatRef.current;
    if (sh) {
      if (!bootPlay) {
        sh.opacity = 0.52;
      } else {
        const shStart = isMobileNow ? 1730 : 2030;
        const shT = Math.min(1, Math.max(0, (elapsedMs - shStart) / 200));
        sh.opacity = 0.52 * shT;
      }
    }

    g.rotation.set(s.curRotX, s.curRotY, 0);
    g.position.set(s.curPosX, s.curPosY, s.curPosZ);

    // 2. One-time pulse-line signal trace (HUD boot: 2550..2300ms desktop / 2150..1900ms mobile)
    const isMobileBoot = typeof window !== 'undefined' && window.innerWidth <= 860;
    const traceStart = isMobileBoot ? 2150 : 2550;
    const traceDur = isMobileBoot ? 470 : 450;
    const traceEnd = traceStart + traceDur;
    const tr = traceRef.current;
    let traceRunning = false;
    if (elapsedMs >= traceStart && elapsedMs <= traceEnd) {
      traceRunning = true;
      const t = Math.min(1, Math.max(0, (elapsedMs - traceStart) / traceDur));
      const te = 1 - Math.pow(1 - t, 3);
      const leadX = -1.4 + te * 3.0;
      tr.clip.constant = leadX;
      tr.trail.constant = -(leadX - 0.6);
      const fadeIn = Math.min(1, t * 5);
      const fadeOut = t > 0.72 ? Math.max(0, 1 - (t - 0.72) / 0.28) : 1;
      tr.mat.opacity = 0.85 * fadeIn * fadeOut;
    } else if (elapsedMs < traceStart) {
      traceRunning = true;
      tr.mat.opacity = 0;
    } else {
      tr.mat.opacity = 0;
      s.introDone = true;
    }

    // Continue requesting frames ONLY while intro/trace is running or pose is still settling
    const settled =
      Math.abs(s.curRotX - targetRotX) < 0.0005 &&
      Math.abs(s.curRotY - targetRotY) < 0.0005 &&
      Math.abs(s.curPosX - targetPosX) < 0.0005 &&
      Math.abs(s.curPosY - targetPosY) < 0.0005 &&
      Math.abs(s.curPosZ - targetPosZ) < 0.0005;

    if (traceRunning || !settled) {
      invalidate();
    }
  });

  return (
    <>
      {/* Upper-left key light casting soft contact shadow onto hero slab */}
      <directionalLight
        position={[-4.2, 5.2, 6.4]}
        intensity={2.95}
        color="#fff6e0"
        castShadow
        shadow-mapSize-width={1024}
        shadow-mapSize-height={1024}
        shadow-camera-near={1}
        shadow-camera-far={18}
        shadow-camera-left={-3.5}
        shadow-camera-right={3.5}
        shadow-camera-top={3.5}
        shadow-camera-bottom={-3.5}
        shadow-bias={-0.0005}
        shadow-radius={5}
      />
      {/* Crisp back-right rim light highlighting chamfered gold bevels */}
      <directionalLight position={[4.6, 2.2, -2.8]} intensity={1.45} color="#ffe394" />
      {/* Subtle lower-left cool fill bounce */}
      <directionalLight position={[-2.5, -3.5, 3.2]} intensity={0.4} color="#cdd2df" />
      <ambientLight intensity={0.42} color="#ffffff" />

      {/* Floating 3D extruded gold Pulse glyph */}
      <group ref={groupRef} rotation={[REST_ROT_X, REST_ROT_Y, 0]} position={[0, REST_POS_Y, 0]}>
        <mesh geometry={glyphGeo} material={goldMaterial} castShadow receiveShadow />
        <group ref={traceGroupRef}>
          {traceGeos.map((geo, idx) => (
            <mesh key={idx} geometry={geo} material={traceMaterial} />
          ))}
        </group>
      </group>

      {/* Shadow-catcher plane on the matte charcoal hero slab */}
      <mesh position={[0.12, -0.10, -0.42]} receiveShadow>
        <planeGeometry args={[12, 8]} />
        <shadowMaterial ref={shadowMatRef} transparent opacity={0} color="#000000" />
      </mesh>
    </>
  );
}

export default function PulseGlyphScene(props: PulseGlyphSceneProps) {
  return (
    <Canvas
      frameloop="demand"
      shadows="percentage"
      dpr={[1, 2]}
      camera={{ position: [0, -0.02, 6.95], fov: 30, near: 0.1, far: 30 }}
      gl={{
        antialias: true,
        alpha: true,
        powerPreference: "high-performance",
        toneMapping: ACESFilmicToneMapping,
        toneMappingExposure: 1.08,
      }}
      style={{ width: "100%", height: "100%", display: "block" }}
    >
      <GlyphRig {...props} />
    </Canvas>
  );
}