"use client";

import React, { useMemo, useRef, useState, useEffect } from "react";
import { Canvas, useThree, useFrame } from "@react-three/fiber";
import { OrbitControls, Html } from "@react-three/drei";
import * as THREE from "three";
import { ZoomIn, ZoomOut, RotateCcw, Home, Eye, EyeOff, Sun, Moon } from "lucide-react";
import { Button } from "@/components/ui/button";
import { WebGLErrorBoundary } from "@/components/visualization/WebGLErrorBoundary";
import { GabGenMasterJson, FloorPlan } from "../../types";

export type BalconyRailingStyle = "concrete" | "glass" | "iron";

interface PlanPreview3DProps {
  data: GabGenMasterJson | null;
  selectedFloorIndex: number | "all";
  explodedMode?: boolean;
  balconyRailingStyle?: BalconyRailingStyle;
  eliaLandscape?: any | null;
  solarEnabled?: boolean;
  solarRoofSide?: "south" | "north" | "east" | "west";
  defaultShowRoof?: boolean;
  showCar?: boolean;
}

type CameraMode = "overview" | "walk" | "plan" | "tour";
type LightMood = "daylight" | "evening";

function getZoneDotColor(roomType: string): string {
  const t = (roomType || "").toLowerCase();
  if (t.includes("living")) return "#f97316";
  if (t.includes("dining")) return "#ef4444";
  if (t.includes("kitchen")) return "#10b981";
  if (t.includes("master") || t.includes("bed")) return "#6366f1";
  if (t.includes("bath") || t.includes("toilet")) return "#0ea5e9";
  if (t.includes("balcony") || t.includes("verandah")) return "#22c55e";
  return "#64748b";
}

function getFloorTint(roomType: string): string {
  const t = (roomType || "").toLowerCase();
  if (t.includes("bath") || t.includes("toilet")) return "#dce5ef";
  if (t.includes("kitchen")) return "#ece9e2";
  if (t.includes("balcony") || t.includes("verandah")) return "#cbd5e1";
  if (t.includes("living") || t.includes("dining")) return "#f5efe6";
  if (t.includes("master") || t.includes("bed")) return "#f3ede4";
  if (t.includes("stair")) return "#e2d9c8";
  return "#f4f1ea";
}

function makeClayTileTexture(): THREE.CanvasTexture | null {
  if (typeof document === "undefined") return null;
  const c = document.createElement("canvas");
  c.width = 256;
  c.height = 256;
  const ctx = c.getContext("2d");
  if (!ctx) return null;
  ctx.fillStyle = "#9c4a32";
  ctx.fillRect(0, 0, 256, 256);
  for (let y = 0; y < 256; y += 24) {
    ctx.fillStyle = "rgba(0,0,0,0.18)";
    ctx.fillRect(0, y, 256, 3);
    for (let x = 0; x < 256; x += 18) {
      ctx.fillStyle = (x + y) % 36 === 0 ? "rgba(255,215,185,0.08)" : "rgba(0,0,0,0.08)";
      ctx.fillRect(x, y + 3, 2, 21);
    }
  }
  const tex = new THREE.CanvasTexture(c);
  tex.wrapS = THREE.RepeatWrapping;
  tex.wrapT = THREE.RepeatWrapping;
  tex.repeat.set(6, 6);
  return tex;
}

function makeStuccoWallTexture(): THREE.CanvasTexture | null {
  if (typeof document === "undefined") return null;
  const c = document.createElement("canvas");
  c.width = 256;
  c.height = 256;
  const ctx = c.getContext("2d");
  if (!ctx) return null;
  ctx.fillStyle = "#f2eee6";
  ctx.fillRect(0, 0, 256, 256);
  for (let i = 0; i < 1800; i++) {
    ctx.fillStyle = i % 2 === 0 ? "rgba(0,0,0,0.025)" : "rgba(255,255,255,0.04)";
    ctx.fillRect((i * 73) % 256, (i * 137) % 256, 2, 2);
  }
  const tex = new THREE.CanvasTexture(c);
  tex.wrapS = THREE.RepeatWrapping;
  tex.wrapT = THREE.RepeatWrapping;
  tex.repeat.set(3, 2);
  return tex;
}

interface StairZone3D {
  minX: number;
  maxX: number;
  minZ: number;
  maxZ: number;
  baseY: number;
  topY: number;
}

const CameraController: React.FC<{
  mode: CameraMode;
  span: number;
  resetNonce: number;
  zoomDelta: { dir: number; nonce: number };
  walkStep: { forward: number; right: number; up?: number; nonce: number };
  teleportTarget: { x: number; y: number; z: number; nonce: number } | null;
  stairZones: StairZone3D[];
}> = ({ mode, span, resetNonce, zoomDelta, walkStep, teleportTarget, stairZones }) => {
  const { camera } = useThree();
  const controlsRef = useRef<any>(null);
  const keysRef = useRef<Set<string>>(new Set());

  const applyWalkDelta = (forwardAmt: number, rightAmt: number, upAmt: number = 0) => {
    if (!controlsRef.current) return;
    const forward = new THREE.Vector3();
    camera.getWorldDirection(forward);
    forward.y = 0;
    if (forward.lengthSq() < 1e-6) forward.set(0, 0, -1);
    forward.normalize();
    const right = new THREE.Vector3().crossVectors(forward, new THREE.Vector3(0, 1, 0)).normalize();
    const delta = new THREE.Vector3()
      .addScaledVector(forward, forwardAmt)
      .addScaledVector(right, rightAmt);
    delta.y = upAmt;
    camera.position.add(delta);
    (controlsRef.current.target as THREE.Vector3).add(delta);

    // Automatic Staircase Climbing: smoothly adjust eye height (1.65m above step) when walking on stairs!
    if (upAmt === 0 && stairZones.length > 0) {
      const cx = camera.position.x;
      const cz = camera.position.z;
      for (const st of stairZones) {
        if (cx >= st.minX - 0.3 && cx <= st.maxX + 0.3 && cz >= st.minZ - 0.3 && cz <= st.maxZ + 0.3) {
          const frac = Math.max(0, Math.min(1, (st.maxZ - cz) / Math.max(0.5, st.maxZ - st.minZ)));
          const targetEyeY = st.baseY + frac * (st.topY - st.baseY) + 1.65;
          const dy = (targetEyeY - camera.position.y) * 0.28;
          camera.position.y += dy;
          (controlsRef.current.target as THREE.Vector3).y += dy;
          break;
        }
      }
    }
    controlsRef.current.update();
  };

  // Smooth continuous walking at 60fps while holding W/A/S/D or Arrow keys
  useFrame((_, delta) => {
    if (mode !== "walk") return;
    const keys = keysRef.current;
    if (keys.size === 0) return;
    const speed = 2.8 * Math.min(delta, 0.05);
    let fwd = 0;
    let rgt = 0;
    if (keys.has("w") || keys.has("arrowup")) fwd += speed;
    if (keys.has("s") || keys.has("arrowdown")) fwd -= speed;
    if (keys.has("a") || keys.has("arrowleft")) rgt -= speed;
    if (keys.has("d") || keys.has("arrowright")) rgt += speed;
    if (fwd !== 0 || rgt !== 0) {
      applyWalkDelta(fwd, rgt, 0);
    }
  });

  useEffect(() => {
    const d = Math.max(15, span * 1.32);
    if (mode === "overview" || mode === "tour") {
      camera.position.set(d * 0.66, d * 0.72, d * 0.72);
      if (controlsRef.current) {
        controlsRef.current.target.set(0, 1.2, 0);
        controlsRef.current.update();
      }
    } else if (mode === "plan") {
      camera.position.set(0, d * 1.45, 0.01);
      if (controlsRef.current) {
        controlsRef.current.target.set(0, 0, 0);
        controlsRef.current.update();
      }
    } else if (mode === "walk") {
      camera.position.set(0, 1.65, 2.2);
      if (controlsRef.current) {
        controlsRef.current.target.set(0, 1.62, 2.08);
        controlsRef.current.update();
      }
    }
  }, [mode, span, resetNonce, camera]);

  // Smooth room/floor teleport in Walk mode
  useEffect(() => {
    if (mode !== "walk" || !teleportTarget || !controlsRef.current) return;
    camera.position.set(teleportTarget.x, teleportTarget.y + 1.65, teleportTarget.z);
    controlsRef.current.target.set(teleportTarget.x, teleportTarget.y + 1.62, teleportTarget.z - 0.12);
    controlsRef.current.update();
  }, [teleportTarget, mode, camera]);

  // Track held keys for smooth continuous walking
  useEffect(() => {
    if (mode !== "walk") {
      keysRef.current.clear();
      return;
    }
    const onDown = (e: KeyboardEvent) => {
      const k = e.key.toLowerCase();
      if (["w", "a", "s", "d", "arrowup", "arrowdown", "arrowleft", "arrowright"].includes(k)) {
        keysRef.current.add(k);
      }
    };
    const onUp = (e: KeyboardEvent) => {
      keysRef.current.delete(e.key.toLowerCase());
    };
    window.addEventListener("keydown", onDown);
    window.addEventListener("keyup", onUp);
    return () => {
      window.removeEventListener("keydown", onDown);
      window.removeEventListener("keyup", onUp);
      keysRef.current.clear();
    };
  }, [mode]);

  // On-screen Walk Pad clicks (Forward/Back/Left/Right/Upstairs/Downstairs)
  useEffect(() => {
    if (mode !== "walk" || !walkStep.nonce) return;
    applyWalkDelta(walkStep.forward, walkStep.right, walkStep.up || 0);
  }, [walkStep, mode]);

  useEffect(() => {
    if (!zoomDelta.nonce || !controlsRef.current) return;
    if (mode === "walk") {
      applyWalkDelta(zoomDelta.dir > 0 ? 1.0 : -1.0, 0, 0);
      return;
    }
    const target = controlsRef.current.target as THREE.Vector3;
    const v = new THREE.Vector3().subVectors(camera.position, target);
    const factor = zoomDelta.dir > 0 ? 0.8 : 1.25;
    v.multiplyScalar(factor);
    if (v.length() >= 3.5 && v.length() <= 140) {
      camera.position.copy(target).add(v);
      controlsRef.current.update();
    }
  }, [zoomDelta, camera, mode]);

  return (
    <OrbitControls
      ref={controlsRef}
      makeDefault
      enableDamping
      dampingFactor={0.07}
      autoRotate={mode === "tour"}
      autoRotateSpeed={1.2}
      rotateSpeed={mode === "walk" ? -0.55 : 0.8}
      minPolarAngle={mode === "walk" ? Math.PI * 0.15 : 0.05}
      maxPolarAngle={mode === "walk" ? Math.PI * 0.85 : Math.PI / 2 - 0.02}
      minDistance={mode === "walk" ? 0.05 : 3}
      maxDistance={mode === "walk" ? 0.25 : 120}
    />
  );
};

const DollhouseScene: React.FC<{
  data: GabGenMasterJson;
  selectedFloorIndex: number | "all";
  explodedMode: boolean;
  showLabels: boolean;
  showRoof: boolean;
  balconyRailingStyle: BalconyRailingStyle;
  eliaLandscape?: any | null;
  solarEnabled?: boolean;
  solarRoofSide?: "south" | "north" | "east" | "west";
  lightMood?: LightMood;
  showCar?: boolean;
}> = ({ data, selectedFloorIndex, explodedMode, showLabels, showRoof, balconyRailingStyle, eliaLandscape, solarEnabled, solarRoofSide = "south", lightMood = "daylight", showCar = false }) => {
  const landPoly = useMemo(() => data.land_info?.source_land_polygon || [], [data.land_info?.source_land_polygon]);
  const floors = data.floor_plan?.floors || [];

  const { centerX, centerY } = useMemo(() => {
    const pts = landPoly.length >= 3 ? landPoly : floors.flatMap((f) => f.rooms.flatMap((r) => r.polygon));
    if (pts.length === 0) return { centerX: 0, centerY: 0 };
    const xs = pts.map((p) => p.x);
    const ys = pts.map((p) => p.y);
    return {
      centerX: (Math.min(...xs) + Math.max(...xs)) / 2,
      centerY: (Math.min(...ys) + Math.max(...ys)) / 2,
    };
  }, [landPoly, floors]);

  const landShape = useMemo(() => {
    if (landPoly.length < 3) return null;
    const shape = new THREE.Shape();
    shape.moveTo(landPoly[0].x - centerX, landPoly[0].y - centerY);
    for (let i = 1; i < landPoly.length; i++) {
      shape.lineTo(landPoly[i].x - centerX, landPoly[i].y - centerY);
    }
    shape.closePath();
    return shape;
  }, [landPoly, centerX, centerY]);

  const activeFloors: FloorPlan[] =
    selectedFloorIndex === "all"
      ? floors
      : floors.filter((f, idx) => (f.floor_index ?? idx) === selectedFloorIndex);

  const roofType = data.roof_geometry?.roof_type || "flat_slab";
  const clayTileTex = useMemo(() => makeClayTileTexture(), []);
  const stuccoTex = useMemo(() => makeStuccoWallTexture(), []);
  const solarCellTex = useMemo(() => {
    if (typeof document === "undefined") return null;
    const c = document.createElement("canvas");
    c.width = 256;
    c.height = 512;
    const ctx = c.getContext("2d");
    if (!ctx) return null;
    ctx.fillStyle = "#0a192f";
    ctx.fillRect(0, 0, 256, 512);
    // Monocrystalline silicon cell grid (4x8 cells)
    const cols = 4;
    const rows = 8;
    const cw = 256 / cols;
    const ch = 512 / rows;
    for (let r = 0; r < rows; r++) {
      for (let col = 0; col < cols; col++) {
        ctx.fillStyle = (r + col) % 2 === 0 ? "#0f294a" : "#0c2240";
        ctx.fillRect(col * cw + 3, r * ch + 3, cw - 6, ch - 6);
      }
    }
    // Silver cell grid lines & fine busbars
    ctx.strokeStyle = "rgba(203,213,225,0.65)";
    ctx.lineWidth = 2;
    for (let col = 1; col < cols; col++) {
      ctx.beginPath();
      ctx.moveTo(col * cw, 0);
      ctx.lineTo(col * cw, 512);
      ctx.stroke();
    }
    for (let r = 1; r < rows; r++) {
      ctx.beginPath();
      ctx.moveTo(0, r * ch);
      ctx.lineTo(256, r * ch);
      ctx.stroke();
    }
    ctx.strokeStyle = "rgba(148,163,184,0.35)";
    ctx.lineWidth = 1;
    for (let col = 0; col < cols; col++) {
      ctx.beginPath();
      ctx.moveTo(col * cw + cw * 0.33, 0);
      ctx.lineTo(col * cw + cw * 0.33, 512);
      ctx.moveTo(col * cw + cw * 0.66, 0);
      ctx.lineTo(col * cw + cw * 0.66, 512);
      ctx.stroke();
    }
    const tex = new THREE.CanvasTexture(c);
    tex.anisotropy = 4;
    return tex;
  }, []);

  const licensePlateTex = useMemo(() => {
    if (typeof document === "undefined") return null;
    const c = document.createElement("canvas");
    c.width = 256;
    c.height = 64;
    const ctx = c.getContext("2d");
    if (!ctx) return null;
    // Authentic Sri Lankan modern white number plate
    ctx.fillStyle = "#f8fafc";
    ctx.fillRect(0, 0, 256, 64);
    ctx.strokeStyle = "#0f172a";
    ctx.lineWidth = 4;
    ctx.strokeRect(2, 2, 252, 60);
    // Sri Lanka left accent strip
    ctx.fillStyle = "#1d4ed8";
    ctx.fillRect(4, 4, 28, 56);
    ctx.fillStyle = "#facc15";
    ctx.font = "bold 12px sans-serif";
    ctx.textAlign = "center";
    ctx.fillText("WP", 18, 28);
    ctx.fillStyle = "#ffffff";
    ctx.font = "bold 10px sans-serif";
    ctx.fillText("SL", 18, 46);
    // Bold CAJ 9339 plate number
    ctx.fillStyle = "#09090b";
    ctx.font = "900 34px Arial, sans-serif";
    ctx.textAlign = "center";
    ctx.textBaseline = "middle";
    ctx.fillText("CAJ 9339", 142, 34);
    const tex = new THREE.CanvasTexture(c);
    tex.anisotropy = 4;
    return tex;
  }, []);

  return (
    <group rotation={[-Math.PI / 2, 0, 0]}>
      {/* 1. Manicured Sunlit Lawn Land Parcel */}
      {landShape && (
        <mesh position={[0, 0, -0.22]} receiveShadow>
          <extrudeGeometry args={[landShape, { depth: 0.22, bevelEnabled: false }]} />
          <meshStandardMaterial color="#82b867" roughness={0.92} />
        </mesh>
      )}

      {/* Perimeter Architectural Hedge & Stone Kerb (hidden in ELIA mode where architectural Thappa + Gate renders) */}
      {!(eliaLandscape || showCar) && landPoly.length >= 3 &&
        landPoly.map((p, i) => {
          const next = landPoly[(i + 1) % landPoly.length];
          const dx = next.x - p.x;
          const dy = next.y - p.y;
          const len = Math.hypot(dx, dy);
          if (len < 0.2) return null;
          const mx = (p.x + next.x) / 2 - centerX;
          const my = (p.y + next.y) / 2 - centerY;
          const ang = Math.atan2(dy, dx);
          return (
            <group key={`perim_${i}`} position={[mx, my, 0]} rotation={[0, 0, ang]}>
              <mesh position={[0, 0, 0.12]} receiveShadow>
                <boxGeometry args={[len, 0.28, 0.24]} />
                <meshStandardMaterial color="#94a3b8" roughness={0.85} />
              </mesh>
              <mesh position={[0, 0, 0.52]} castShadow receiveShadow>
                <boxGeometry args={[len, 0.22, 0.65]} />
                <meshStandardMaterial color="#4b7f49" roughness={0.9} />
              </mesh>
            </group>
          );
        })}

      {/* 1B. Exterior 0.70m Concrete Plinth Protection Apron around House Perimeter (ge watema eliye kotasa) */}
      {(() => {
        const gf = floors.find((f) => (f.floor_index ?? 0) === 0) || floors[0];
        const gfPts = gf ? gf.rooms.flatMap((r) => r.polygon || []) : [];
        if (gfPts.length < 3) return null;
        const hx1 = Math.min(...gfPts.map((p) => p.x)) - centerX;
        const hx2 = Math.max(...gfPts.map((p) => p.x)) - centerX;
        const hy1 = Math.min(...gfPts.map((p) => p.y)) - centerY;
        const hy2 = Math.max(...gfPts.map((p) => p.y)) - centerY;
        const ap = 0.72;
        const ver = gf?.rooms.find((r) => {
          const t = (r.type || r.name || "").toLowerCase();
          return t.includes("verandah") || t.includes("porch");
        });
        const gar = gf?.rooms.find((r) => (r.type || "").toLowerCase().includes("garage"));
        const landMinY = landPoly.length >= 3 ? Math.min(...landPoly.map((p) => p.y)) - centerY : hy1 - 3.0;

        return (
          <group>
            {/* Walk-Around Exterior Concrete Plinth Apron (all 4 sides around house!) */}
            <mesh position={[(hx1 + hx2) / 2, (hy1 + hy2) / 2, 0.04]} receiveShadow>
              <boxGeometry args={[hx2 - hx1 + ap * 2, hy2 - hy1 + ap * 2, 0.08]} />
              <meshStandardMaterial color="#cbd5e1" roughness={0.82} />
            </mesh>
            {/* 3 Front Entrance Steps leading up onto Front Verandah (Isthoppuwa) */}
            {ver && ver.polygon && ver.polygon.length >= 3 && (() => {
              const vxs = ver.polygon.map((p) => p.x - centerX);
              const vys = ver.polygon.map((p) => p.y - centerY);
              const vCx = (Math.min(...vxs) + Math.max(...vxs)) / 2;
              const vMinY = Math.min(...vys);
              const stepW = Math.min(1.8, Math.max(1.2, (Math.max(...vxs) - Math.min(...vxs)) * 0.52));
              return (
                <group>
                  {[0, 1, 2].map((si) => (
                    <mesh key={`ent_step_${si}`} position={[vCx, vMinY - 0.18 * (si + 1), 0.16 - si * 0.05]} castShadow receiveShadow>
                      <boxGeometry args={[stepW, 0.22, 0.07]} />
                      <meshStandardMaterial color="#e2e8f0" roughness={0.75} />
                    </mesh>
                  ))}
                  {/* Front Garden Paved Walkway from Road Edge to Verandah Steps */}
                  {vMinY - 0.65 > landMinY + 0.3 && (
                    <mesh position={[vCx, (landMinY + vMinY - 0.55) / 2, 0.02]} receiveShadow>
                      <boxGeometry args={[1.45, Math.max(0.5, vMinY - 0.55 - landMinY), 0.04]} />
                      <meshStandardMaterial color="#cbd5e1" roughness={0.85} />
                    </mesh>
                  )}
                </group>
              );
            })()}
            {/* Paved Concrete Driveway Strip leading into Attached Car Porch */}
            {gar && gar.polygon && gar.polygon.length >= 3 && (() => {
              const gxs = gar.polygon.map((p) => p.x - centerX);
              const gys = gar.polygon.map((p) => p.y - centerY);
              const gCx = (Math.min(...gxs) + Math.max(...gxs)) / 2;
              const gW = Math.max(2.4, (Math.max(...gxs) - Math.min(...gxs)) * 0.85);
              const gMinY = Math.min(...gys);
              if (gMinY <= landMinY + 0.3) return null;
              return (
                <mesh position={[gCx, (landMinY + gMinY) / 2, 0.025]} receiveShadow>
                  <boxGeometry args={[gW, Math.max(0.6, gMinY - landMinY), 0.05]} />
                  <meshStandardMaterial color="#94a3b8" roughness={0.85} />
                </mesh>
              );
            })()}
          </group>
        );
      })()}
      {activeFloors.map((fl, fArrIdx) => {
        const floorBaseZ = explodedMode ? fArrIdx * 4.5 : fArrIdx * 2.95;
        const wallH = 2.75;

        return (
          <group key={fl.floor_id} position={[0, 0, floorBaseZ]}>
            {/* Floor Slabs, Plinth & 3D Staircase Flights */}
            {fl.rooms.map((rm) => {
              const pts = rm.polygon;
              if (!pts || pts.length < 3) return null;
              const shape = new THREE.Shape();
              shape.moveTo(pts[0].x - centerX, pts[0].y - centerY);
              for (let i = 1; i < pts.length; i++) {
                shape.lineTo(pts[i].x - centerX, pts[i].y - centerY);
              }
              shape.closePath();

              const cx = rm.center.x - centerX;
              const cy = rm.center.y - centerY;
              const dotColor = getZoneDotColor(rm.type);
              const rxs = pts.map((p) => p.x - centerX);
              const rys = pts.map((p) => p.y - centerY);
              const rMinX = Math.min(...rxs), rMaxX = Math.max(...rxs);
              const rMinY = Math.min(...rys), rMaxY = Math.max(...rys);

              return (
                <group key={rm.room_id}>
                  {/* Raised Architectural Floor Slab */}
                  <mesh position={[0, 0, 0.02]} receiveShadow castShadow>
                    <extrudeGeometry args={[shape, { depth: 0.18, bevelEnabled: false }]} />
                    <meshStandardMaterial color={getFloorTint(rm.type)} roughness={0.72} />
                  </mesh>

                  {/* Realistic 3D Extruded Concrete Staircase Steps (only on floors ascending to a floor above or accessible rooftop; top floor shows stairwell landing + safety railing!) */}
                  {rm.is_structural_stair && (() => {
                    const flIdx = fl.floor_index ?? fArrIdx;
                    const isTopFloor = flIdx >= floors.length - 1 && roofType !== "accessible_rooftop";
                    if (isTopFloor) {
                      return (
                        <group>
                          {/* Top-Floor Stairwell Safety Glass & Steel Railing around Landing */}
                          <mesh position={[(rMinX + rMaxX) / 2, rMinY + 0.06, 0.2 + 0.50]} castShadow>
                            <boxGeometry args={[Math.max(0.8, rMaxX - rMinX - 0.15), 0.04, 0.95]} />
                            <meshStandardMaterial color="#38bdf8" transparent opacity={0.32} roughness={0.08} />
                          </mesh>
                          <mesh position={[(rMinX + rMaxX) / 2, rMinY + 0.06, 0.2 + 0.98]} castShadow>
                            <boxGeometry args={[Math.max(0.8, rMaxX - rMinX - 0.15), 0.06, 0.05]} />
                            <meshStandardMaterial color="#475569" metalness={0.8} roughness={0.25} />
                          </mesh>
                        </group>
                      );
                    }
                    return (
                      <group>
                        {Array.from({ length: 12 }).map((_, sIdx) => {
                          const stepD = (rMaxY - rMinY) / 12;
                          const stepH = (wallH / 12) * (sIdx + 1);
                          return (
                            <mesh
                              key={`step3d_${sIdx}`}
                              position={[(rMinX + rMaxX) / 2, rMinY + stepD * (sIdx + 0.5), 0.2 + stepH / 2]}
                              castShadow
                              receiveShadow
                            >
                              <boxGeometry args={[Math.max(0.8, rMaxX - rMinX - 0.15), stepD * 0.96, stepH]} />
                              <meshStandardMaterial color="#d6cfc2" roughness={0.8} />
                            </mesh>
                          );
                        })}
                        {/* Brushed Steel Handrail + Glass Balustrade along Staircase */}
                        <mesh position={[rMaxX - 0.10, (rMinY + rMaxY) / 2, 0.2 + wallH * 0.55]} castShadow>
                          <boxGeometry args={[0.04, Math.max(0.8, rMaxY - rMinY - 0.1), 0.75]} />
                          <meshStandardMaterial color="#38bdf8" transparent opacity={0.35} roughness={0.08} />
                        </mesh>
                        <mesh position={[rMaxX - 0.10, (rMinY + rMaxY) / 2, 0.2 + wallH * 0.55 + 0.40]} castShadow>
                          <boxGeometry args={[0.06, Math.max(0.8, rMaxY - rMinY - 0.1), 0.05]} />
                          <meshStandardMaterial color="#475569" metalness={0.8} roughness={0.25} />
                        </mesh>
                      </group>
                    );
                  })()}

                  {/* Floating Video-Style Pill Room Label */}
                  {showLabels && (
                    <Html position={[cx, cy, wallH + 0.42]} center distanceFactor={22} zIndexRange={[10, 0]}>
                      <div className="px-2.5 py-1 rounded-full bg-white/95 shadow-md border border-slate-200/90 flex items-center gap-1.5 whitespace-nowrap pointer-events-none select-none">
                        <span className="w-2 h-2 rounded-full shrink-0" style={{ backgroundColor: dotColor }} />
                        <span className="text-[10px] font-bold tracking-wide text-slate-900 uppercase">
                          {rm.name}
                        </span>
                        <span className="text-[9px] font-mono text-slate-500">
                          {rm.area.toFixed(0)}m²
                        </span>
                      </div>
                    </Html>
                  )}
                </group>
              );
            })}

            {/* Crisp Architectural Walls WITH REAL OPEN DOORWAYS, WINDOW APERTURES & 1.0m OPEN BALCONY CEMENT PARAPETS */}
            {fl.walls.map((w) => {
              const dx = w.end.x - w.start.x;
              const dy = w.end.y - w.start.y;
              const len = Math.hypot(dx, dy);
              if (len < 0.15) return null;
              const ux = dx / len;
              const uy = dy / len;
              const sx = w.start.x - centerX;
              const sy = w.start.y - centerY;
              const ang = Math.atan2(dy, dx);
              const isExt = w.wall_type === "exterior";
              const thick = isExt ? 0.23 : 0.14;
              const wallCol = isExt ? "#f3f0e8" : "#ffffff";

              // Check if this exterior wall belongs to an Attached Car Porch / Garage -> Open Vehicle Portal (Columns + Top Beam)!
              const isGarageExtWall =
                isExt &&
                (w.related_room_ids || []).length > 0 &&
                (w.related_room_ids || []).every((rid) => {
                  const rm = fl.rooms.find((r) => r.room_id === rid);
                  return (rm?.type || "").toLowerCase().includes("garage");
                });

              if (isGarageExtWall) {
                // Only render open-sky Pergola Roof Beams if there is NO upper-floor room/slab directly above this Car Porch!
                const garRoom = (w.related_room_ids || [])
                  .map((rid) => fl.rooms.find((r) => r.room_id === rid))
                  .find((r) => r && (r.type || "").toLowerCase().includes("garage"));
                const hasUpperFloorAbove =
                  floors.length > 1 &&
                  garRoom &&
                  floors.some(
                    (uf) =>
                      (uf.floor_index ?? 0) > (fl.floor_index ?? 0) &&
                      uf.rooms.some(
                        (ur) =>
                          ur.center &&
                          garRoom.center &&
                          Math.hypot(ur.center.x - garRoom.center.x, ur.center.y - garRoom.center.y) < 3.2
                      )
                  );
                const beamCount = Math.max(3, Math.floor(len / 0.65));
                return (
                  <group key={w.wall_id} position={[sx, sy, 0.2]} rotation={[0, 0, ang]}>
                    {/* Corner Structural Pillars + Overhead Lintel Beam */}
                    <mesh position={[0.16, 0, wallH / 2]} castShadow receiveShadow>
                      <boxGeometry args={[0.32, 0.32, wallH]} />
                      <meshStandardMaterial color="#e2e8f0" roughness={0.7} />
                    </mesh>
                    <mesh position={[len - 0.16, 0, wallH / 2]} castShadow receiveShadow>
                      <boxGeometry args={[0.32, 0.32, wallH]} />
                      <meshStandardMaterial color="#e2e8f0" roughness={0.7} />
                    </mesh>
                    <mesh position={[len / 2, 0, wallH - 0.22]} castShadow receiveShadow>
                      <boxGeometry args={[len, 0.26, 0.44]} />
                      <meshStandardMaterial color="#f3f0e8" roughness={0.68} />
                    </mesh>
                    {/* Open-Sky Pergola Roof Beams ONLY when no upper room sits above this Car Porch */}
                    {!hasUpperFloorAbove &&
                      Array.from({ length: beamCount }).map((_, bIdx) => {
                        const bx = ((bIdx + 0.5) / beamCount) * len;
                        return (
                          <mesh key={`pergola_${bIdx}`} position={[bx, -1.35, wallH - 0.10]} castShadow>
                            <boxGeometry args={[0.14, 2.7, 0.22]} />
                            <meshStandardMaterial color="#e2e8f0" roughness={0.65} />
                          </mesh>
                        );
                      })}
                  </group>
                );
              }

              // Check if this exterior wall belongs to a Ground-Floor Front Verandah (Isthoppuwa) -> Pillared Open Entrance Porch!
              // Match if ANY related room is verandah/porch (never enclose Verandah with solid exterior walls!)
              const isVerandahExtWall =
                isExt &&
                (fl.floor_index ?? 0) === 0 &&
                (w.related_room_ids || []).some((rid) => {
                  const rm = fl.rooms.find((r) => r.room_id === rid);
                  const rt = (rm?.type || rm?.name || "").toLowerCase();
                  return rt.includes("verandah") || rt.includes("porch");
                });

              if (isVerandahExtWall) {
                const halfGap = Math.min(0.85, len * 0.28);
                const sideLen = Math.max(0.25, len / 2 - halfGap);
                return (
                  <group key={w.wall_id} position={[sx, sy, 0.2]} rotation={[0, 0, ang]}>
                    {/* Left & Right Verandah Columns */}
                    <mesh position={[0.14, 0, wallH / 2]} castShadow>
                      <boxGeometry args={[0.28, 0.28, wallH]} />
                      <meshStandardMaterial color="#ffffff" roughness={0.55} />
                    </mesh>
                    <mesh position={[len - 0.14, 0, wallH / 2]} castShadow>
                      <boxGeometry args={[0.28, 0.28, wallH]} />
                      <meshStandardMaterial color="#ffffff" roughness={0.55} />
                    </mesh>
                    {/* Top Verandah Fascia Beam */}
                    <mesh position={[len / 2, 0, wallH - 0.16]} castShadow>
                      <boxGeometry args={[len, 0.24, 0.32]} />
                      <meshStandardMaterial color="#f3f0e8" roughness={0.65} />
                    </mesh>
                    {/* Low 0.90m Side Half-Parapets leaving Center Walk-In Entrance Open! */}
                    {len >= 2.2 && (
                      <>
                        <mesh position={[sideLen / 2, 0, 0.45]} castShadow receiveShadow>
                          <boxGeometry args={[sideLen, 0.18, 0.90]} />
                          <meshStandardMaterial color="#e2e8f0" roughness={0.72} />
                        </mesh>
                        <mesh position={[len - sideLen / 2, 0, 0.45]} castShadow receiveShadow>
                          <boxGeometry args={[sideLen, 0.18, 0.90]} />
                          <meshStandardMaterial color="#e2e8f0" roughness={0.72} />
                        </mesh>
                      </>
                    )}
                  </group>
                );
              }

              // Check if this exterior wall belongs to an open Balcony -> 1.05m Cement Parapet Wall!
              const isBalconyExtWall =
                isExt &&
                (w.related_room_ids || []).length > 0 &&
                (w.related_room_ids || []).every((rid) => {
                  const rm = fl.rooms.find((r) => r.room_id === rid);
                  const rt = (rm?.type || rm?.name || "").toLowerCase();
                  return rt.includes("balcony") || rt.includes("terrace");
                });

              if (isBalconyExtWall) {
                const parapetH = 1.02;
                if (balconyRailingStyle === "glass") {
                  const postCount = Math.max(2, Math.round(len / 1.35) + 1);
                  return (
                    <group key={w.wall_id} position={[sx, sy, 0.2]} rotation={[0, 0, ang]}>
                      {/* Low 0.16m Concrete Upstand Kerb */}
                      <mesh position={[len / 2, 0, 0.08]} castShadow receiveShadow>
                        <boxGeometry args={[len, 0.18, 0.16]} />
                        <meshStandardMaterial color="#cbd5e1" roughness={0.75} />
                      </mesh>
                      {/* Tempered Blue-Tinted Architectural Glass Panel */}
                      <mesh position={[len / 2, 0, 0.16 + (parapetH - 0.20) / 2]}>
                        <boxGeometry args={[Math.max(0.1, len - 0.08), 0.035, parapetH - 0.20]} />
                        <meshStandardMaterial color="#38bdf8" transparent opacity={0.40} metalness={0.35} roughness={0.06} />
                      </mesh>
                      {/* Brushed Stainless-Steel Top Handrail */}
                      <mesh position={[len / 2, 0, parapetH]} castShadow>
                        <boxGeometry args={[len + 0.04, 0.07, 0.055]} />
                        <meshStandardMaterial color="#e2e8f0" metalness={0.85} roughness={0.2} />
                      </mesh>
                      {/* Stainless Vertical Balustrade Posts */}
                      {Array.from({ length: postCount }).map((_, pIdx) => {
                        const px = postCount === 1 ? len / 2 : (len * pIdx) / (postCount - 1);
                        return (
                          <mesh key={`gpost_${pIdx}`} position={[px, 0, parapetH / 2]} castShadow>
                            <boxGeometry args={[0.05, 0.06, parapetH]} />
                            <meshStandardMaterial color="#94a3b8" metalness={0.8} roughness={0.25} />
                          </mesh>
                        );
                      })}
                    </group>
                  );
                }

                if (balconyRailingStyle === "iron") {
                  const picketCount = Math.max(4, Math.floor(len / 0.15));
                  return (
                    <group key={w.wall_id} position={[sx, sy, 0.2]} rotation={[0, 0, ang]}>
                      {/* Low 0.14m Concrete Kerb */}
                      <mesh position={[len / 2, 0, 0.07]} receiveShadow>
                        <boxGeometry args={[len, 0.18, 0.14]} />
                        <meshStandardMaterial color="#cbd5e1" roughness={0.78} />
                      </mesh>
                      {/* Black Powder-Coated Wrought-Iron Corner Posts + Top & Bottom Rails */}
                      <mesh position={[0.04, 0, parapetH / 2]} castShadow>
                        <boxGeometry args={[0.07, 0.07, parapetH + 0.04]} />
                        <meshStandardMaterial color="#0f172a" metalness={0.65} roughness={0.35} />
                      </mesh>
                      <mesh position={[len - 0.04, 0, parapetH / 2]} castShadow>
                        <boxGeometry args={[0.07, 0.07, parapetH + 0.04]} />
                        <meshStandardMaterial color="#0f172a" metalness={0.65} roughness={0.35} />
                      </mesh>
                      <mesh position={[len / 2, 0, parapetH]} castShadow>
                        <boxGeometry args={[len, 0.06, 0.05]} />
                        <meshStandardMaterial color="#1e293b" metalness={0.7} roughness={0.3} />
                      </mesh>
                      <mesh position={[len / 2, 0, 0.20]} castShadow>
                        <boxGeometry args={[len, 0.045, 0.035]} />
                        <meshStandardMaterial color="#1e293b" metalness={0.7} roughness={0.3} />
                      </mesh>
                      {/* Vertical Wrought-Iron / Steel Pickets */}
                      {Array.from({ length: picketCount }).map((_, kIdx) => {
                        const kx = ((kIdx + 0.5) / picketCount) * len;
                        return (
                          <mesh key={`ipicket_${kIdx}`} position={[kx, 0, 0.20 + (parapetH - 0.20) / 2]} castShadow>
                            <boxGeometry args={[0.022, 0.022, parapetH - 0.20]} />
                            <meshStandardMaterial color="#1e293b" metalness={0.65} roughness={0.35} />
                          </mesh>
                        );
                      })}
                    </group>
                  );
                }

                // Default 'concrete': Decorative Modern Architectural Grooved Concrete Low Parapet + End Piers + Coping Cap!
                return (
                  <group key={w.wall_id} position={[sx, sy, 0.2]} rotation={[0, 0, ang]}>
                    {/* Main 0.98m Solid Concrete Low Parapet Body */}
                    <mesh position={[len / 2, 0, parapetH / 2]} castShadow receiveShadow>
                      <boxGeometry args={[len, 0.17, parapetH]} />
                      <meshStandardMaterial color="#e5e7eb" roughness={0.70} />
                    </mesh>
                    {/* Decorative Architectural End Piers */}
                    <mesh position={[0.12, 0, (parapetH + 0.06) / 2]} castShadow>
                      <boxGeometry args={[0.24, 0.24, parapetH + 0.06]} />
                      <meshStandardMaterial color="#f8fafc" roughness={0.62} />
                    </mesh>
                    <mesh position={[len - 0.12, 0, (parapetH + 0.06) / 2]} castShadow>
                      <boxGeometry args={[0.24, 0.24, parapetH + 0.06]} />
                      <meshStandardMaterial color="#f8fafc" roughness={0.62} />
                    </mesh>
                    {/* Horizontal Decorative Architectural Shadow Groove Strips */}
                    {len > 0.8 && (
                      <>
                        <mesh position={[len / 2, 0, parapetH * 0.42]}>
                          <boxGeometry args={[Math.max(0.2, len - 0.5), 0.19, 0.035]} />
                          <meshStandardMaterial color="#94a3b8" roughness={0.65} />
                        </mesh>
                        <mesh position={[len / 2, 0, parapetH * 0.72]}>
                          <boxGeometry args={[Math.max(0.2, len - 0.5), 0.19, 0.035]} />
                          <meshStandardMaterial color="#94a3b8" roughness={0.65} />
                        </mesh>
                      </>
                    )}
                    {/* Crisp Dark Slate Coping Top Cap */}
                    <mesh position={[len / 2, 0, parapetH + 0.035]} castShadow>
                      <boxGeometry args={[len + 0.04, 0.23, 0.065]} />
                      <meshStandardMaterial color="#334155" roughness={0.55} />
                    </mesh>
                  </group>
                );
              }

              // Collect all doors & windows lying on this wall segment (distance <= 0.35m)
              const openings: { t0: number; t1: number; kind: "door" | "window"; sill: number; lintel: number }[] = [];
              (fl.doors || []).forEach((d) => {
                const px = d.position.x - w.start.x;
                const py = d.position.y - w.start.y;
                const proj = px * ux + py * uy;
                const perp = Math.abs(-px * uy + py * ux);
                if (perp <= 0.38 && proj >= 0.05 && proj <= len - 0.05) {
                  const hw = ((d as any).width_m ?? 0.9) / 2;
                  openings.push({ t0: Math.max(0.02, proj - hw), t1: Math.min(len - 0.02, proj + hw), kind: "door", sill: 0, lintel: 2.12 });
                }
              });
              (fl.windows || []).forEach((win) => {
                const px = win.position.x - w.start.x;
                const py = win.position.y - w.start.y;
                const proj = px * ux + py * uy;
                const perp = Math.abs(-px * uy + py * ux);
                if (perp <= 0.38 && proj >= 0.05 && proj <= len - 0.05) {
                  const hw = ((win as any).width_m ?? 1.2) / 2;
                  const wh = (win as any).height_m ?? 1.2;
                  openings.push({ t0: Math.max(0.02, proj - hw), t1: Math.min(len - 0.02, proj + hw), kind: "window", sill: 0.9, lintel: Math.min(wallH - 0.15, 0.9 + wh) });
                }
              });
              openings.sort((a, b) => a.t0 - b.t0);

              // Build solid wall piers between openings + lintel/sill headers above/below openings
              const segments: { s0: number; s1: number; z0: number; z1: number }[] = [];
              let cursor = 0;
              for (const op of openings) {
                if (op.t0 > cursor + 0.03) {
                  segments.push({ s0: cursor, s1: op.t0, z0: 0, z1: wallH });
                }
                // Wall header (lintel) above door or window
                if (wallH - op.lintel > 0.05) {
                  segments.push({ s0: op.t0, s1: op.t1, z0: op.lintel, z1: wallH });
                }
                // Sill wall below window (doors stay 100% OPEN from z=0 to z=2.12m!)
                if (op.kind === "window" && op.sill > 0.05) {
                  segments.push({ s0: op.t0, s1: op.t1, z0: 0, z1: op.sill });
                }
                cursor = Math.max(cursor, op.t1);
              }
              if (len - cursor > 0.03) {
                segments.push({ s0: cursor, s1: len, z0: 0, z1: wallH });
              }

              return (
                <group key={w.wall_id} position={[sx, sy, 0.2]} rotation={[0, 0, ang]}>
                  {segments.map((seg, sIdx) => {
                    const segLen = seg.s1 - seg.s0;
                    const segH = seg.z1 - seg.z0;
                    if (segLen < 0.03 || segH < 0.03) return null;
                    const midX = (seg.s0 + seg.s1) / 2;
                    const midZ = (seg.z0 + seg.z1) / 2;
                    return (
                      <mesh key={`${w.wall_id}_seg_${sIdx}`} position={[midX, 0, midZ]} castShadow receiveShadow>
                        <boxGeometry args={[segLen, thick, segH]} />
                        <meshStandardMaterial color={wallCol} map={isExt ? stuccoTex : null} roughness={0.72} />
                      </mesh>
                    );
                  })}
                  {/* Continuous Crisp Architectural Cut-Top Cap */}
                  <mesh position={[len / 2, 0, wallH + 0.025]}>
                    <boxGeometry args={[len + 0.02, thick + 0.015, 0.05]} />
                    <meshStandardMaterial color="#1e293b" roughness={0.75} />
                  </mesh>
                </group>
              );
            })}

            {/* Realistic Open Timber Doorway Frames + 90° Swung Door Leaf */}
            {(fl.doors || []).map((d, idx) => {
              const dw = (d as any).width_m ?? 0.9;
              const isVert = (d as any).wall_axis === "vertical";
              const doorCol = d.is_external_entrance ? "#78350f" : "#92400e";
              return (
                <group
                  key={d.door_id || `d3d_${idx}`}
                  position={[d.position.x - centerX, d.position.y - centerY, 0.2]}
                  rotation={[0, 0, isVert ? Math.PI / 2 : 0]}
                >
                  {/* Left & Right Jambs + Top Header */}
                  <mesh position={[-dw / 2, 0, 1.05]} castShadow>
                    <boxGeometry args={[0.08, 0.28, 2.1]} />
                    <meshStandardMaterial color={doorCol} roughness={0.55} />
                  </mesh>
                  <mesh position={[dw / 2, 0, 1.05]} castShadow>
                    <boxGeometry args={[0.08, 0.28, 2.1]} />
                    <meshStandardMaterial color={doorCol} roughness={0.55} />
                  </mesh>
                  <mesh position={[0, 0, 2.12]} castShadow>
                    <boxGeometry args={[dw + 0.1, 0.28, 0.09]} />
                    <meshStandardMaterial color={doorCol} roughness={0.55} />
                  </mesh>
                  {/* Open Door Leaf: Double-Leaf Teak Main Entrance Door for D1, Single Leaf for Internal Doors! */}
                  {d.is_external_entrance ? (
                    <>
                      <mesh position={[-dw / 2 + 0.04, dw * 0.25, 1.05]} castShadow>
                        <boxGeometry args={[0.055, dw * 0.46, 2.08]} />
                        <meshStandardMaterial color="#7c2d12" roughness={0.42} />
                      </mesh>
                      <mesh position={[dw / 2 - 0.04, dw * 0.25, 1.05]} castShadow>
                        <boxGeometry args={[0.055, dw * 0.46, 2.08]} />
                        <meshStandardMaterial color="#7c2d12" roughness={0.42} />
                      </mesh>
                    </>
                  ) : (
                    <mesh position={[-dw / 2 + 0.04, dw / 2, 1.05]} castShadow>
                      <boxGeometry args={[0.05, dw * 0.92, 2.06]} />
                      <meshStandardMaterial color="#b45309" roughness={0.5} />
                    </mesh>
                  )}
                </group>
              );
            })}

            {/* Realistic Aluminum-Framed Glass Windows with Sill & Center Mullion */}
            {(fl.windows || []).map((w, idx) => {
              const ww = (w as any).width_m ?? 1.2;
              const wh = (w as any).height_m ?? 1.2;
              const isVert = (w as any).wall_axis === "vertical" || w.orientation === "east" || w.orientation === "west";
              return (
                <group
                  key={w.window_id || `w3d_${idx}`}
                  position={[w.position.x - centerX, w.position.y - centerY, 0.2 + 0.9 + wh / 2]}
                  rotation={[0, 0, isVert ? Math.PI / 2 : 0]}
                >
                  {/* Glass Pane */}
                  <mesh>
                    <boxGeometry args={[ww - 0.08, 0.08, wh - 0.08]} />
                    <meshStandardMaterial color="#38bdf8" transparent opacity={0.48} metalness={0.4} roughness={0.1} />
                  </mesh>
                  {/* Aluminum Frame Top / Bottom / Sides / Center Mullion */}
                  <mesh position={[0, 0, -wh / 2]}>
                    <boxGeometry args={[ww + 0.14, 0.34, 0.08]} />
                    <meshStandardMaterial color="#334155" roughness={0.5} />
                  </mesh>
                  <mesh position={[0, 0, wh / 2]}>
                    <boxGeometry args={[ww + 0.06, 0.28, 0.07]} />
                    <meshStandardMaterial color="#334155" roughness={0.5} />
                  </mesh>
                  <mesh position={[0, 0, 0]}>
                    <boxGeometry args={[0.05, 0.26, wh]} />
                    <meshStandardMaterial color="#334155" roughness={0.5} />
                  </mesh>
                </group>
              );
            })}
          </group>
        );
      })}

      {/* 3. Realistic 3D Roof (Pitched Gable / Flat Terrace with Parapet) when Show Roof is ON */}
      {showRoof && activeFloors.length > 0 && (() => {
        const topPts = activeFloors[activeFloors.length - 1].rooms.flatMap((r) => r.polygon);
        if (topPts.length < 3) return null;
        const minX = Math.min(...topPts.map((p) => p.x)) - centerX - 0.45;
        const maxX = Math.max(...topPts.map((p) => p.x)) - centerX + 0.45;
        const minY = Math.min(...topPts.map((p) => p.y)) - centerY - 0.45;
        const maxY = Math.max(...topPts.map((p) => p.y)) - centerY + 0.45;
        const rw = maxX - minX;
        const rl = maxY - minY;
        const topZ = (explodedMode ? (activeFloors.length - 1) * 4.5 : (activeFloors.length - 1) * 3.05) + 2.98;

        if (roofType === "hip") {
          const ridgeH = Math.min(2.6, Math.max(rw, rl) * 0.22);
          const rad = Math.max(rw, rl) * 0.72;
          return (
            <group position={[(minX + maxX) / 2, (minY + maxY) / 2, topZ]}>
              <mesh position={[0, 0, ridgeH / 2]} rotation={[Math.PI / 2, Math.PI / 4, 0]} castShadow receiveShadow>
                <coneGeometry args={[rad, ridgeH, 4]} />
                <meshStandardMaterial map={clayTileTex} color="#b45a3c" roughness={0.72} />
              </mesh>
              <mesh position={[0, 0, -0.06]} receiveShadow>
                <boxGeometry args={[rw + 0.3, rl + 0.3, 0.12]} />
                <meshStandardMaterial color="#475569" roughness={0.7} />
              </mesh>
            </group>
          );
        }

        if (roofType === "gable" || roofType === "mono_pitch") {
          const halfW = rw / 2;
          const ridgeH = Math.min(2.4, rw * 0.24);
          const slopeLen = Math.hypot(halfW, ridgeH);
          const tilt = Math.atan2(ridgeH, halfW);
          return (
            <group position={[(minX + maxX) / 2, (minY + maxY) / 2, topZ]}>
              <mesh position={[-halfW / 2, 0, ridgeH / 2]} rotation={[0, -tilt, 0]} castShadow receiveShadow>
                <boxGeometry args={[slopeLen + 0.2, rl, 0.14]} />
                <meshStandardMaterial map={clayTileTex} color="#b45a3c" roughness={0.75} />
              </mesh>
              {roofType === "gable" && (
                <mesh position={[halfW / 2, 0, ridgeH / 2]} rotation={[0, tilt, 0]} castShadow receiveShadow>
                  <boxGeometry args={[slopeLen + 0.2, rl, 0.14]} />
                  <meshStandardMaterial map={clayTileTex} color="#b45a3c" roughness={0.75} />
                </mesh>
              )}
            </group>
          );
        }

        // Flat Concrete Slab / Accessible Rooftop Terrace with Parapet
        return (
          <group position={[(minX + maxX) / 2, (minY + maxY) / 2, topZ]}>
            <mesh castShadow receiveShadow>
              <boxGeometry args={[rw, rl, 0.22]} />
              <meshStandardMaterial color="#64748b" roughness={0.8} />
            </mesh>
            {roofType === "accessible_rooftop" && (
              <>
                <mesh position={[0, -rl / 2 + 0.08, 0.55]}><boxGeometry args={[rw, 0.16, 0.9]} /><meshStandardMaterial color="#cbd5e1" /></mesh>
                <mesh position={[0, rl / 2 - 0.08, 0.55]}><boxGeometry args={[rw, 0.16, 0.9]} /><meshStandardMaterial color="#cbd5e1" /></mesh>
                <mesh position={[-rw / 2 + 0.08, 0, 0.55]}><boxGeometry args={[0.16, rl, 0.9]} /><meshStandardMaterial color="#cbd5e1" /></mesh>
                <mesh position={[rw / 2 - 0.08, 0, 0.55]}><boxGeometry args={[0.16, rl, 0.9]} /><meshStandardMaterial color="#cbd5e1" /></mesh>
              </>
            )}
          </group>
        );
      })()}

      {/* 5. Component 4 (ELIA) Rooftop Solar PV Panel Array — flush on the exact sun-facing roof slope */}
      {solarEnabled && showRoof && (() => {
        const topFloor = activeFloors[activeFloors.length - 1];
        if (!topFloor || !topFloor.rooms.length) return null;
        const pts = topFloor.rooms.flatMap((r) => r.polygon);
        if (!pts.length) return null;
        const minX = Math.min(...pts.map((p) => p.x)) - centerX;
        const maxX = Math.max(...pts.map((p) => p.x)) - centerX;
        const minY = Math.min(...pts.map((p) => p.y)) - centerY;
        const maxY = Math.max(...pts.map((p) => p.y)) - centerY;
        const rw = maxX - minX;
        const rl = maxY - minY;
        const rcx = (minX + maxX) / 2;
        const rcy = (minY + maxY) / 2;
        const topFloorIdx = topFloor.floor_index ?? activeFloors.length - 1;
        const roofBaseZ = (topFloorIdx + 1) * (explodedMode ? 4.4 : 3.0) + 0.12;
        const isFlat = roofType === "flat_slab" || roofType === "accessible_rooftop";
        const ridgeH = isFlat ? 0.25 : Math.min(2.6, Math.max(1.4, Math.min(rw, rl) * 0.26));
        const slopeAngle = isFlat ? 0.2 : Math.atan2(ridgeH, (rl / 2) + 0.55);
        const cols = Math.max(2, Math.min(6, Math.floor((rw - 1.4) / 1.08)));
        const startX = rcx - ((cols - 1) * 1.06) / 2;
        // Position flush on the sun-facing slope (south = front/-Y, north = rear/+Y)
        const offsetAlongSlope = isFlat ? 0 : (rl * 0.22);
        const panelY = solarRoofSide === "north" ? rcy + offsetAlongSlope : rcy - offsetAlongSlope;
        const solarZ = isFlat
          ? roofBaseZ + 0.38
          : roofBaseZ + ridgeH * 0.54 + 0.12;
        const tiltX = solarRoofSide === "north" ? -slopeAngle : slopeAngle;
        return (
          <group position={[0, panelY, solarZ]}>
            {/* Twin aluminum mounting rails */}
            <mesh position={[rcx, 0.35, -0.04]} rotation={[tiltX, 0, 0]} castShadow>
              <boxGeometry args={[cols * 1.06 + 0.3, 0.06, 0.05]} />
              <meshStandardMaterial color="#cbd5e1" metalness={0.85} roughness={0.22} />
            </mesh>
            <mesh position={[rcx, -0.35, -0.04]} rotation={[tiltX, 0, 0]} castShadow>
              <boxGeometry args={[cols * 1.06 + 0.3, 0.06, 0.05]} />
              <meshStandardMaterial color="#cbd5e1" metalness={0.85} roughness={0.22} />
            </mesh>
            {Array.from({ length: cols }).map((_, i) => (
              <group key={`elia_pv_${i}`} position={[startX + i * 1.06, 0, 0]} rotation={[tiltX, 0, 0]}>
                {/* Silver anodized aluminum frame */}
                <mesh castShadow>
                  <boxGeometry args={[1.0, 1.66, 0.05]} />
                  <meshStandardMaterial color="#e2e8f0" metalness={0.85} roughness={0.2} />
                </mesh>
                {/* Realistic monocrystalline cell grid glass */}
                <mesh position={[0, 0, 0.03]} castShadow>
                  <boxGeometry args={[0.93, 1.59, 0.014]} />
                  <meshStandardMaterial
                    map={solarCellTex || undefined}
                    color="#ffffff"
                    metalness={0.55}
                    roughness={0.14}
                  />
                </mesh>
              </group>
            ))}
          </group>
        );
      })()}

      {/* 6. Component 4 (ELIA) Landscape Overlay: Realistic Tropical Palms, Trees, Flowering Shrubs, Seating, Lights, Car */}
      {(eliaLandscape || showCar) && (() => {
        const getXY = (obj: any): [number, number] | null => {
          if (!obj) return null;
          if (Array.isArray(obj) && obj.length >= 2 && typeof obj[0] === "number") return [obj[0], obj[1]];
          if (typeof obj.x === "number" && typeof obj.y === "number") return [obj.x, obj.y];
          return null;
        };
        const vegNodes: any[] = Array.isArray(eliaLandscape?.vegetation_nodes) ? eliaLandscape.vegetation_nodes : [];
        const lightNodes: any[] = Array.isArray(eliaLandscape?.outdoor_lighting)
          ? eliaLandscape.outdoor_lighting
          : Array.isArray(eliaLandscape?.outdoor_lighting?.nodes)
          ? eliaLandscape.outdoor_lighting.nodes
          : [];
        const seatNodes: any[] = [
          ...(Array.isArray(eliaLandscape?.seating) ? eliaLandscape.seating : []),
          ...(Array.isArray(eliaLandscape?.outdoor_elements) ? eliaLandscape.outdoor_elements : []),
        ];
        return (
          <group>
            {vegNodes.map((v, idx) => {
              const xy = getXY(v.position || v.center || v);
              if (!xy) return null;
              const px = xy[0] - centerX;
              const py = xy[1] - centerY;
              const cat = String(v.category || v.type || "shrub").toLowerCase();
              const sp = String(v.species || v.name || "").toLowerCase();
              const isPalm = cat.includes("palm") || sp.includes("palm") || sp.includes("areca") || sp.includes("coconut");
              const isTree = isPalm || cat.includes("tree") || sp.includes("frangipani") || sp.includes("araliya") || sp.includes("naa");
              const hasBlossoms = sp.includes("frangipani") || sp.includes("araliya") || sp.includes("bougainvillea") || idx % 3 === 0;
              if (isPalm) {
                return (
                  <group key={`elia_veg_${idx}`} position={[px, py, 0.04]}>
                    {/* Soil/mulch bed ring */}
                    <mesh position={[0, 0, 0.03]} rotation={[Math.PI / 2, 0, 0]}>
                      <cylinderGeometry args={[0.55, 0.62, 0.06, 12]} />
                      <meshStandardMaterial color="#4a3728" roughness={0.95} />
                    </mesh>
                    {/* Tall slender palm trunk */}
                    <mesh position={[0, 0, 1.85]} rotation={[Math.PI / 2, 0, 0]} castShadow>
                      <cylinderGeometry args={[0.1, 0.19, 3.7, 10]} />
                      <meshStandardMaterial color="#78614e" roughness={0.92} />
                    </mesh>
                    {/* 8 Radiating arched palm fronds */}
                    {Array.from({ length: 8 }).map((_, fi) => {
                      const ang = (fi / 8) * Math.PI * 2;
                      return (
                        <group key={`frond_${fi}`} position={[0, 0, 3.65]} rotation={[0, 0, ang]}>
                          <mesh position={[0.75, 0, 0.15]} rotation={[0, 0.32, 0]} castShadow>
                            <boxGeometry args={[1.65, 0.34, 0.05]} />
                            <meshStandardMaterial color={fi % 2 === 0 ? "#2d6a4f" : "#3a7d44"} roughness={0.8} />
                          </mesh>
                          <mesh position={[1.45, 0, -0.18]} rotation={[0, 0.68, 0]} castShadow>
                            <boxGeometry args={[0.85, 0.24, 0.04]} />
                            <meshStandardMaterial color="#40916c" roughness={0.82} />
                          </mesh>
                        </group>
                      );
                    })}
                  </group>
                );
              }
              if (isTree) {
                return (
                  <group key={`elia_veg_${idx}`} position={[px, py, 0.04]}>
                    {/* Soil/mulch ring */}
                    <mesh position={[0, 0, 0.03]} rotation={[Math.PI / 2, 0, 0]}>
                      <cylinderGeometry args={[0.65, 0.72, 0.06, 12]} />
                      <meshStandardMaterial color="#4a3728" roughness={0.95} />
                    </mesh>
                    {/* Main trunk + angled branches */}
                    <mesh position={[0, 0, 1.05]} rotation={[Math.PI / 2, 0, 0]} castShadow>
                      <cylinderGeometry args={[0.14, 0.24, 2.1, 10]} />
                      <meshStandardMaterial color="#5c4033" roughness={0.92} />
                    </mesh>
                    <mesh position={[0.35, 0.15, 1.85]} rotation={[Math.PI / 2 - 0.35, 0, -0.4]} castShadow>
                      <cylinderGeometry args={[0.07, 0.12, 1.0, 8]} />
                      <meshStandardMaterial color="#5c4033" roughness={0.92} />
                    </mesh>
                    <mesh position={[-0.32, -0.18, 1.8]} rotation={[Math.PI / 2 + 0.35, 0, 0.4]} castShadow>
                      <cylinderGeometry args={[0.07, 0.12, 0.95, 8]} />
                      <meshStandardMaterial color="#5c4033" roughness={0.92} />
                    </mesh>
                    {/* Multi-cluster organic tropical canopy */}
                    <mesh position={[0, 0, 2.75]} castShadow>
                      <dodecahedronGeometry args={[1.15, 1]} />
                      <meshStandardMaterial color="#1b5e20" roughness={0.86} />
                    </mesh>
                    <mesh position={[0.65, 0.35, 2.35]} castShadow>
                      <dodecahedronGeometry args={[0.85, 1]} />
                      <meshStandardMaterial color="#2e7d32" roughness={0.86} />
                    </mesh>
                    <mesh position={[-0.6, -0.3, 2.4]} castShadow>
                      <dodecahedronGeometry args={[0.82, 1]} />
                      <meshStandardMaterial color="#388e3c" roughness={0.86} />
                    </mesh>
                    <mesh position={[0.15, -0.6, 2.3]} castShadow>
                      <dodecahedronGeometry args={[0.75, 1]} />
                      <meshStandardMaterial color="#2e7d32" roughness={0.86} />
                    </mesh>
                    {hasBlossoms && (
                      <>
                        <mesh position={[0.45, 0.55, 2.85]}><sphereGeometry args={[0.18, 8, 8]} /><meshStandardMaterial color={sp.includes("bougainvillea") ? "#ec4899" : "#fef9c3"} roughness={0.65} /></mesh>
                        <mesh position={[-0.45, 0.25, 2.95]}><sphereGeometry args={[0.16, 8, 8]} /><meshStandardMaterial color={sp.includes("bougainvillea") ? "#f43f5e" : "#ffffff"} roughness={0.65} /></mesh>
                        <mesh position={[0.1, -0.5, 2.75]}><sphereGeometry args={[0.17, 8, 8]} /><meshStandardMaterial color={sp.includes("bougainvillea") ? "#ec4899" : "#fef08a"} roughness={0.65} /></mesh>
                      </>
                    )}
                  </group>
                );
              }
              return (
                <group key={`elia_veg_${idx}`} position={[px, py, 0.04]}>
                  <mesh position={[0, 0, 0.32]} castShadow>
                    <dodecahedronGeometry args={[0.48, 1]} />
                    <meshStandardMaterial color="#2e7d32" roughness={0.88} />
                  </mesh>
                  <mesh position={[0.3, 0.18, 0.26]} castShadow>
                    <dodecahedronGeometry args={[0.36, 1]} />
                    <meshStandardMaterial color="#43a047" roughness={0.88} />
                  </mesh>
                  <mesh position={[-0.25, -0.15, 0.28]} castShadow>
                    <dodecahedronGeometry args={[0.34, 1]} />
                    <meshStandardMaterial color="#1b5e20" roughness={0.88} />
                  </mesh>
                  <mesh position={[0.2, 0.14, 0.54]}>
                    <sphereGeometry args={[0.12, 8, 8]} />
                    <meshStandardMaterial color={idx % 2 === 0 ? "#f472b6" : "#fbbf24"} roughness={0.6} />
                  </mesh>
                  <mesh position={[-0.18, 0.18, 0.48]}>
                    <sphereGeometry args={[0.1, 8, 8]} />
                    <meshStandardMaterial color="#ffffff" roughness={0.6} />
                  </mesh>
                </group>
              );
            })}
            {lightNodes.map((l, idx) => {
              const xy = getXY(l.position || l.center || l);
              if (!xy) return null;
              const px = xy[0] - centerX;
              const py = xy[1] - centerY;
              const isNight = lightMood === "evening";
              return (
                <group key={`elia_light_${idx}`} position={[px, py, 0.05]}>
                  <mesh position={[0, 0, 0.45]} rotation={[Math.PI / 2, 0, 0]} castShadow>
                    <cylinderGeometry args={[0.05, 0.07, 0.9, 8]} />
                    <meshStandardMaterial color="#1e293b" metalness={0.7} roughness={0.3} />
                  </mesh>
                  <mesh position={[0, 0, 0.95]}>
                    <sphereGeometry args={[0.11, 12, 12]} />
                    <meshStandardMaterial
                      color="#fef08a"
                      emissive="#facc15"
                      emissiveIntensity={isNight ? 2.5 : 0.4}
                    />
                  </mesh>
                  {isNight && <pointLight position={[0, 0, 1.05]} intensity={1.8} distance={6} color="#fde047" />}
                </group>
              );
            })}
            {seatNodes.map((s, idx) => {
              const xy = getXY(s.position || s.center || s);
              if (!xy) return null;
              const px = xy[0] - centerX;
              const py = xy[1] - centerY;
              return (
                <group key={`elia_seat_${idx}`} position={[px, py, 0.05]}>
                  {/* Paved patio base under seating set */}
                  <mesh position={[0, 0, 0.02]} receiveShadow>
                    <boxGeometry args={[2.3, 2.0, 0.04]} />
                    <meshStandardMaterial color="#cbd5e1" roughness={0.85} />
                  </mesh>
                  {/* Outdoor Wooden Garden Table */}
                  <mesh position={[0, 0, 0.74]} castShadow receiveShadow>
                    <boxGeometry args={[1.45, 0.8, 0.08]} />
                    <meshStandardMaterial color="#8d5524" roughness={0.7} />
                  </mesh>
                  {[[-0.6, -0.32], [0.6, -0.32], [-0.6, 0.32], [0.6, 0.32]].map(([lx, ly], li) => (
                    <mesh key={`tl_${li}`} position={[lx, ly, 0.37]} castShadow>
                      <boxGeometry args={[0.08, 0.08, 0.72]} />
                      <meshStandardMaterial color="#334155" metalness={0.5} roughness={0.4} />
                    </mesh>
                  ))}
                  {/* Bench 1 (Front) */}
                  <mesh position={[0, -0.72, 0.44]} castShadow>
                    <boxGeometry args={[1.35, 0.36, 0.07]} />
                    <meshStandardMaterial color="#92400e" roughness={0.72} />
                  </mesh>
                  <mesh position={[-0.52, -0.72, 0.22]} castShadow><boxGeometry args={[0.08, 0.32, 0.42]} /><meshStandardMaterial color="#334155" roughness={0.5} /></mesh>
                  <mesh position={[0.52, -0.72, 0.22]} castShadow><boxGeometry args={[0.08, 0.32, 0.42]} /><meshStandardMaterial color="#334155" roughness={0.5} /></mesh>
                  {/* Bench 2 (Back) */}
                  <mesh position={[0, 0.72, 0.44]} castShadow>
                    <boxGeometry args={[1.35, 0.36, 0.07]} />
                    <meshStandardMaterial color="#92400e" roughness={0.72} />
                  </mesh>
                  <mesh position={[-0.52, 0.72, 0.22]} castShadow><boxGeometry args={[0.08, 0.32, 0.42]} /><meshStandardMaterial color="#334155" roughness={0.5} /></mesh>
                  <mesh position={[0.52, 0.72, 0.22]} castShadow><boxGeometry args={[0.08, 0.32, 0.42]} /><meshStandardMaterial color="#334155" roughness={0.5} /></mesh>
                </group>
              );
            })}

            {/* Walking Paths (Stepping Stones from ELIA access/pathways) */}
            {(() => {
              const rawPaths: any[] = Array.isArray(eliaLandscape?.access?.pedestrian_paths)
                ? eliaLandscape.access.pedestrian_paths
                : Array.isArray(eliaLandscape?.pathways)
                ? eliaLandscape.pathways
                : [];
              const stones: [number, number][] = [];
              for (const path of rawPaths) {
                const pts = Array.isArray(path) ? path : (Array.isArray(path?.points) ? path.points : []);
                for (let i = 0; i < pts.length - 1; i++) {
                  const p1 = getXY(pts[i]);
                  const p2 = getXY(pts[i + 1]);
                  if (!p1 || !p2) continue;
                  const dist = Math.hypot(p2[0] - p1[0], p2[1] - p1[1]);
                  const steps = Math.max(1, Math.floor(dist / 0.75));
                  for (let s = 0; s <= steps; s++) {
                    const t = s / steps;
                    stones.push([p1[0] + (p2[0] - p1[0]) * t, p1[1] + (p2[1] - p1[1]) * t]);
                  }
                }
              }
              return stones.map(([sx, sy], si) => (
                <mesh key={`elia_stone_${si}`} position={[sx - centerX, sy - centerY, 0.06]} receiveShadow>
                  <boxGeometry args={[0.62, 0.45, 0.05]} />
                  <meshStandardMaterial color="#d6d3d1" roughness={0.88} />
                </mesh>
              ));
            })()}

            {/* Parked Modern Luxury Car in Garage / Car Porch with CAJ 9339 Number Plates */}
            {showCar && (() => {
              const gFloor = floors.find((f, idx) => (f.floor_index ?? idx) === 0) || floors[0];
              if (!gFloor || !gFloor.rooms?.length) return null;
              const garageRoom =
                gFloor.rooms.find((r) => `${(r as any).room_type || r.type || ""}`.toLowerCase().includes("garage")) ||
                gFloor.rooms.find((r) => {
                  const t = `${(r as any).room_type || r.type || ""} ${r.name || ""}`.toLowerCase();
                  return t.includes("garage") || t.includes("car porch") || t.includes("car") || t.includes("park");
                });
              let carX = 0;
              let carY = 0;
              if (garageRoom && garageRoom.polygon?.length >= 3) {
                const gxs = garageRoom.polygon.map((p) => p.x);
                const gys = garageRoom.polygon.map((p) => p.y);
                carX = (Math.min(...gxs) + Math.max(...gxs)) / 2 - centerX;
                carY = (Math.min(...gys) + Math.max(...gys)) / 2 - centerY;
              } else {
                // Fallback: park on front driveway just in front of house
                const allPts = gFloor.rooms.flatMap((r) => r.polygon);
                const minX = Math.min(...allPts.map((p) => p.x));
                const minY = Math.min(...allPts.map((p) => p.y));
                carX = minX + 1.8 - centerX;
                carY = minY - 2.6 - centerY;
              }
              const isNight = lightMood === "evening";
              return (
                <group position={[carX, carY, 0.14]}>
                  {/* Lower sleek SUV body chassis (metallic silver-blue for high visibility) */}
                  <mesh position={[0, 0, 0.58]} castShadow receiveShadow>
                    <boxGeometry args={[1.86, 4.25, 0.64]} />
                    <meshStandardMaterial color="#1e3a5f" metalness={0.82} roughness={0.18} />
                  </mesh>
                  {/* Sculpted hood & rear deck */}
                  <mesh position={[0, -0.35, 0.96]} castShadow>
                    <boxGeometry args={[1.7, 2.25, 0.38]} />
                    <meshStandardMaterial color="#254b7a" metalness={0.8} roughness={0.2} />
                  </mesh>
                  {/* Tinted Cabin Glasshouse */}
                  <mesh position={[0, 0.18, 1.18]} castShadow>
                    <boxGeometry args={[1.6, 2.05, 0.56]} />
                    <meshStandardMaterial color="#0f172a" metalness={0.9} roughness={0.08} transparent opacity={0.88} />
                  </mesh>
                  {/* Sleek Roof Panel */}
                  <mesh position={[0, 0.2, 1.48]} castShadow>
                    <boxGeometry args={[1.52, 1.65, 0.07]} />
                    <meshStandardMaterial color="#1e3a5f" metalness={0.85} roughness={0.18} />
                  </mesh>
                  {/* Side Mirrors */}
                  <mesh position={[-0.96, -0.45, 0.92]} castShadow><boxGeometry args={[0.16, 0.1, 0.1]} /><meshStandardMaterial color="#0f172a" metalness={0.8} roughness={0.2} /></mesh>
                  <mesh position={[0.96, -0.45, 0.92]} castShadow><boxGeometry args={[0.16, 0.1, 0.1]} /><meshStandardMaterial color="#0f172a" metalness={0.8} roughness={0.2} /></mesh>
                  {/* 4 Wheels with Dark Rubber Tires & Silver Alloy Rims */}
                  {[[-0.88, -1.28], [0.88, -1.28], [-0.88, 1.28], [0.88, 1.28]].map(([wx, wy], wi) => (
                    <group key={`cw_${wi}`} position={[wx, wy, 0.34]}>
                      <mesh rotation={[0, 0, Math.PI / 2]} castShadow>
                        <cylinderGeometry args={[0.34, 0.34, 0.24, 16]} />
                        <meshStandardMaterial color="#18181b" roughness={0.9} />
                      </mesh>
                      <mesh rotation={[0, 0, Math.PI / 2]}>
                        <cylinderGeometry args={[0.2, 0.2, 0.26, 12]} />
                        <meshStandardMaterial color="#cbd5e1" metalness={0.9} roughness={0.2} />
                      </mesh>
                    </group>
                  ))}
                  {/* Front Grille */}
                  <mesh position={[0, -2.14, 0.52]}>
                    <boxGeometry args={[0.98, 0.04, 0.22]} />
                    <meshStandardMaterial color="#334155" metalness={0.7} roughness={0.35} />
                  </mesh>
                  {/* Glowing LED Headlights (Front = -Y, outside 4.25m chassis) */}
                  {[-0.66, 0.66].map((hx, hi) => (
                    <mesh key={`hl_${hi}`} position={[hx, -2.14, 0.66]}>
                      <boxGeometry args={[0.38, 0.06, 0.14]} />
                      <meshStandardMaterial
                        color="#ffffff"
                        emissive="#e0f2fe"
                        emissiveIntensity={isNight ? 3.5 : 1.4}
                      />
                    </mesh>
                  ))}
                  {/* Red LED Taillights (Rear = +Y, outside 4.25m chassis) */}
                  {[-0.66, 0.66].map((tx, ti) => (
                    <mesh key={`tl_${ti}`} position={[tx, 2.14, 0.68]}>
                      <boxGeometry args={[0.42, 0.06, 0.14]} />
                      <meshStandardMaterial color="#ef4444" emissive="#dc2626" emissiveIntensity={isNight ? 2.8 : 1.0} />
                    </mesh>
                  ))}
                  {/* Front Number Plate: CAJ 9339 (mounted cleanly outside front bumper) */}
                  <mesh position={[0, -2.16, 0.36]} rotation={[Math.PI / 2, 0, 0]}>
                    <planeGeometry args={[0.64, 0.17]} />
                    <meshBasicMaterial map={licensePlateTex || undefined} side={THREE.DoubleSide} />
                  </mesh>
                  {/* Rear Number Plate: CAJ 9339 (mounted cleanly outside rear bumper) */}
                  <mesh position={[0, 2.16, 0.42]} rotation={[-Math.PI / 2, 0, Math.PI]}>
                    <planeGeometry args={[0.64, 0.17]} />
                    <meshBasicMaterial map={licensePlateTex || undefined} side={THREE.DoubleSide} />
                  </mesh>
                </group>
              );
            })()}

            {/* Architectural Perimeter Boundary Walls (Thappa) + Main Gate with Pillars & Lights */}
            {landPoly.length >= 3 && (() => {
              const isNight = lightMood === "evening";
              // Always pick the front-most edge (lowest average Y) with length >= 3m for the Main Gate
              let frontEdgeIdx = -1;
              let bestAvgY = Infinity;
              landPoly.forEach((p, i) => {
                const next = landPoly[(i + 1) % landPoly.length];
                const len = Math.hypot(next.x - p.x, next.y - p.y);
                const avgY = (p.y + next.y) / 2;
                if (len >= 3.0 && avgY < bestAvgY) {
                  bestAvgY = avgY;
                  frontEdgeIdx = i;
                }
              });
              return (
                <group>
                  {landPoly.map((p, i) => {
                    const next = landPoly[(i + 1) % landPoly.length];
                    const dx = next.x - p.x;
                    const dy = next.y - p.y;
                    const len = Math.hypot(dx, dy);
                    if (len < 0.5) return null;
                    const mx = (p.x + next.x) / 2 - centerX;
                    const my = (p.y + next.y) / 2 - centerY;
                    const ang = Math.atan2(dy, dx);
                    const isFrontEdge = i === frontEdgeIdx;
                    if (isFrontEdge) {
                      const gateW = Math.min(4.2, len * 0.32);
                      const sideLen = Math.max(0.5, (len - gateW) / 2);
                      return (
                        <group key={`thappa_front_${i}`} position={[mx, my, 0]} rotation={[0, 0, ang]}>
                          {/* Left & Right front boundary wall segments */}
                          <mesh position={[-(gateW / 2 + sideLen / 2), 0, 0.95]} castShadow receiveShadow>
                            <boxGeometry args={[sideLen, 0.22, 1.9]} />
                            <meshStandardMaterial color="#e7e5e4" roughness={0.78} />
                          </mesh>
                          <mesh position={[gateW / 2 + sideLen / 2, 0, 0.95]} castShadow receiveShadow>
                            <boxGeometry args={[sideLen, 0.22, 1.9]} />
                            <meshStandardMaterial color="#e7e5e4" roughness={0.78} />
                          </mesh>
                          {/* Two Main Gate Pillars with Pillar-Top Lanterns + Front Sconce Lights */}
                          {[-gateW / 2, gateW / 2].map((gx, gi) => {
                            const gateLightsOn = lightNodes.length > 0 || eliaLandscape?.outdoor_lighting !== false;
                            return (
                              <group key={`gp_${gi}`} position={[gx, 0, 0]}>
                                <mesh position={[0, 0, 1.1]} castShadow receiveShadow>
                                  <boxGeometry args={[0.42, 0.42, 2.2]} />
                                  <meshStandardMaterial color="#f5f5f4" roughness={0.7} />
                                </mesh>
                                <mesh position={[0, 0, 2.24]} castShadow>
                                  <boxGeometry args={[0.5, 0.5, 0.08]} />
                                  <meshStandardMaterial color="#475569" roughness={0.6} />
                                </mesh>
                                {gateLightsOn && (
                                  <>
                                    {/* Pillar-top architectural lantern */}
                                    <mesh position={[0, 0, 2.34]}>
                                      <boxGeometry args={[0.24, 0.24, 0.1]} />
                                      <meshStandardMaterial color="#1e293b" metalness={0.75} roughness={0.3} />
                                    </mesh>
                                    <mesh position={[0, 0, 2.52]}>
                                      <boxGeometry args={[0.2, 0.2, 0.26]} />
                                      <meshStandardMaterial
                                        color="#fef08a"
                                        emissive="#f59e0b"
                                        emissiveIntensity={isNight ? 3.5 : 1.1}
                                      />
                                    </mesh>
                                    <mesh position={[0, 0, 2.68]}>
                                      <boxGeometry args={[0.28, 0.28, 0.06]} />
                                      <meshStandardMaterial color="#1e293b" metalness={0.75} roughness={0.3} />
                                    </mesh>
                                    {/* Front-facing up-down pillar sconce */}
                                    <mesh position={[0, -0.24, 1.65]}>
                                      <boxGeometry args={[0.14, 0.08, 0.26]} />
                                      <meshStandardMaterial color="#1e293b" metalness={0.7} roughness={0.3} />
                                    </mesh>
                                    <mesh position={[0, -0.24, 1.8]}>
                                      <boxGeometry args={[0.12, 0.07, 0.05]} />
                                      <meshStandardMaterial color="#fef08a" emissive="#facc15" emissiveIntensity={isNight ? 3.2 : 1.0} />
                                    </mesh>
                                    <mesh position={[0, -0.24, 1.5]}>
                                      <boxGeometry args={[0.12, 0.07, 0.05]} />
                                      <meshStandardMaterial color="#fef08a" emissive="#facc15" emissiveIntensity={isNight ? 3.2 : 1.0} />
                                    </mesh>
                                    <pointLight
                                      position={[0, -0.35, 2.45]}
                                      intensity={isNight ? 2.6 : 0.45}
                                      distance={7.5}
                                      color="#fde047"
                                    />
                                  </>
                                )}
                              </group>
                            );
                          })}
                          {/* Double Wooden-Slat & Steel Main Gate Panels (opened inward 75° so driveway & parked car are clearly visible!) */}
                          <mesh position={[-gateW / 2 + 0.15, 0.85, 0.92]} rotation={[0, 0, 1.25]} castShadow>
                            <boxGeometry args={[gateW / 2 - 0.12, 0.08, 1.75]} />
                            <meshStandardMaterial color="#78350f" roughness={0.68} />
                          </mesh>
                          <mesh position={[gateW / 2 - 0.15, 0.85, 0.92]} rotation={[0, 0, -1.25]} castShadow>
                            <boxGeometry args={[gateW / 2 - 0.12, 0.08, 1.75]} />
                            <meshStandardMaterial color="#78350f" roughness={0.68} />
                          </mesh>
                        </group>
                      );
                    }
                    return (
                      <group key={`thappa_${i}`} position={[mx, my, 0]} rotation={[0, 0, ang]}>
                        <mesh position={[0, 0, 0.95]} castShadow receiveShadow>
                          <boxGeometry args={[len, 0.22, 1.9]} />
                          <meshStandardMaterial color="#e7e5e4" roughness={0.78} />
                        </mesh>
                        <mesh position={[0, 0, 1.95]} castShadow>
                          <boxGeometry args={[len + 0.06, 0.28, 0.07]} />
                          <meshStandardMaterial color="#94a3b8" roughness={0.65} />
                        </mesh>
                      </group>
                    );
                  })}
                </group>
              );
            })()}
          </group>
        );
      })()}
    </group>
  );
};

export const PlanPreview3D: React.FC<PlanPreview3DProps> = ({
  data,
  selectedFloorIndex,
  explodedMode = false,
  balconyRailingStyle,
  eliaLandscape = null,
  solarEnabled = false,
  solarRoofSide = "south",
  defaultShowRoof = false,
  showCar = false,
}) => {
  const resolvedRailing: BalconyRailingStyle =
    balconyRailingStyle || ((data?.floor_plan as any)?.balcony_railing_style as BalconyRailingStyle) || "concrete";
  const [cameraMode, setCameraMode] = useState<CameraMode>("overview");
  const [lightMood, setLightMood] = useState<LightMood>("daylight");
  const [showLabels, setShowLabels] = useState(!eliaLandscape);
  const [showRoof, setShowRoof] = useState(defaultShowRoof);
  const [resetNonce, setResetNonce] = useState(0);
  const [zoomDelta, setZoomDelta] = useState({ dir: 0, nonce: 0 });
  const [walkStep, setWalkStep] = useState<{ forward: number; right: number; up?: number; nonce: number }>({ forward: 0, right: 0, up: 0, nonce: 0 });
  const [teleportTarget, setTeleportTarget] = useState<{ x: number; y: number; z: number; nonce: number } | null>(null);

  if (!data || !data.floor_plan?.floors?.length) {
    return (
      <div className="h-[560px] flex items-center justify-center text-muted-foreground text-xs bg-slate-950 rounded-xl border border-border">
        Generate a floor plan first to view the 3D Architectural Cutaway.
      </div>
    );
  }

  const landPoly = data.land_info?.source_land_polygon || [];
  const xs = landPoly.map((p) => p.x);
  const ys = landPoly.map((p) => p.y);
  const span = xs.length ? Math.max(12, Math.max(...xs) - Math.min(...xs), Math.max(...ys) - Math.min(...ys)) : 18;
  const centerX = xs.length ? (Math.min(...xs) + Math.max(...xs)) / 2 : 0;
  const centerY = ys.length ? (Math.min(...ys) + Math.max(...ys)) / 2 : 0;

  const floors = data.floor_plan.floors;
  const totalRooms = floors.reduce((s, f) => s + (f.rooms?.length || 0), 0);
  const totalSqm = floors.reduce((s, f) => s + (f.rooms || []).reduce((rs, r) => rs + (r.area || 0), 0), 0);
  const totalSqft = Math.round(totalSqm * 10.7639);

  // Compute 3D Staircase climb zones & Quick-Walk Room Teleports
  const stairZones: StairZone3D[] = [];
  const quickWalkRooms: { label: string; x: number; y: number; z: number }[] = [];
  floors.forEach((fl, fIdx) => {
    const baseY = explodedMode ? fIdx * 4.5 : fIdx * 3.05;
    (fl.rooms || []).forEach((rm) => {
      const rx = rm.center.x - centerX;
      const rz = -(rm.center.y - centerY);
      quickWalkRooms.push({
        label: floors.length > 1 ? `${rm.name} (F${fIdx})` : rm.name,
        x: rx,
        y: baseY,
        z: rz,
      });
      if (rm.is_structural_stair && rm.polygon?.length >= 3) {
        const rxs = rm.polygon.map((p) => p.x - centerX);
        const rzs = rm.polygon.map((p) => -(p.y - centerY));
        stairZones.push({
          minX: Math.min(...rxs),
          maxX: Math.max(...rxs),
          minZ: Math.min(...rzs),
          maxZ: Math.max(...rzs),
          baseY,
          topY: baseY + 3.05,
        });
      }
    });
  });

  return (
    <div id="gab-3d-canvas" className="relative w-full h-[560px] rounded-xl overflow-hidden border border-border bg-[#d8e6cf]">
      {/* Top-Left Video-Style Mode Pill Bar: Overview | Walk | Plan | Tour */}
      <div className="absolute top-3 left-3 z-20 flex items-center gap-1 bg-slate-900/90 backdrop-blur-md p-1 rounded-xl border border-slate-700/80 shadow-lg">
        {(
          [
            { id: "overview", label: "Overview" },
            { id: "walk", label: "Walk" },
            { id: "plan", label: "Plan" },
            { id: "tour", label: "Tour" },
          ] as const
        ).map((m) => (
          <button
            key={m.id}
            type="button"
            onClick={() => {
              setCameraMode(m.id);
              setResetNonce((n) => n + 1);
            }}
            className={`px-3 py-1.5 rounded-lg text-xs font-semibold transition-all ${
              cameraMode === m.id
                ? "bg-orange-500 text-white shadow-sm"
                : "text-slate-300 hover:text-white hover:bg-slate-800"
            }`}
          >
            {m.label}
          </button>
        ))}
      </div>

      {/* Top-Right Controls: Daylight/Evening, Roof Cutaway, Labels, Zoom */}
      <div className="absolute top-3 right-3 z-20 flex flex-wrap items-center gap-1.5">
        <Button
          size="sm"
          variant="secondary"
          className="h-8 px-2.5 text-[11px] bg-slate-900/90 text-slate-100 hover:bg-slate-800 border border-slate-700 gap-1"
          onClick={() => setLightMood((m) => (m === "daylight" ? "evening" : "daylight"))}
          title="Toggle Daylight / Evening Architectural Lighting"
        >
          {lightMood === "daylight" ? <Sun className="w-3.5 h-3.5 text-amber-400" /> : <Moon className="w-3.5 h-3.5 text-sky-300" />}
          {lightMood === "daylight" ? "Day" : "Evening"}
        </Button>
        <Button
          size="sm"
          variant="secondary"
          className="h-8 px-2.5 text-[11px] bg-slate-900/90 text-slate-100 hover:bg-slate-800 border border-slate-700 gap-1"
          onClick={() => setShowRoof((v) => !v)}
        >
          <Home className="w-3.5 h-3.5" /> {showRoof ? "Hide Roof" : "Show Roof"}
        </Button>
        <Button
          size="sm"
          variant="secondary"
          className="h-8 px-2.5 text-[11px] bg-slate-900/90 text-slate-100 hover:bg-slate-800 border border-slate-700 gap-1"
          onClick={() => setShowLabels((v) => !v)}
        >
          {showLabels ? <EyeOff className="w-3.5 h-3.5" /> : <Eye className="w-3.5 h-3.5" />} Labels
        </Button>
        <Button
          size="sm"
          variant="secondary"
          className="h-8 w-8 p-0 bg-slate-900/90 text-slate-100 hover:bg-slate-800 border border-slate-700"
          onClick={() => setZoomDelta((z) => ({ dir: 1, nonce: z.nonce + 1 }))}
          title="Zoom In"
        >
          <ZoomIn className="w-3.5 h-3.5" />
        </Button>
        <Button
          size="sm"
          variant="secondary"
          className="h-8 w-8 p-0 bg-slate-900/90 text-slate-100 hover:bg-slate-800 border border-slate-700"
          onClick={() => setZoomDelta((z) => ({ dir: -1, nonce: z.nonce + 1 }))}
          title="Zoom Out"
        >
          <ZoomOut className="w-3.5 h-3.5" />
        </Button>
        <Button
          size="sm"
          variant="secondary"
          className="h-8 w-8 p-0 bg-slate-900/90 text-slate-100 hover:bg-slate-800 border border-slate-700"
          onClick={() => {
            setCameraMode("overview");
            setResetNonce((n) => n + 1);
          }}
          title="Reset Camera"
        >
          <RotateCcw className="w-3.5 h-3.5" />
        </Button>
      </div>

      {/* Bottom-Left Architectural Summary Badge */}
      <div className="absolute bottom-3 left-3 z-20 bg-slate-900/90 backdrop-blur-md px-3.5 py-2 rounded-xl border border-slate-700/80 text-white shadow-lg pointer-events-none">
        <div className="text-xs font-bold">
          {data.project_name || "Architectural Floor Plan"} ({totalSqft.toLocaleString()} sq ft)
        </div>
        <div className="text-[10px] text-slate-300 font-mono">
          {totalSqm.toFixed(1)} m² • {totalRooms} rooms • {floors.length} {floors.length === 1 ? "Storey" : "Storeys"} • Walls-Only Architectural 3D
        </div>
      </div>

      {/* Bottom-Right First-Person Walk Pad + Climb Stairs + Quick Room Jump (Visible in Walk Mode) */}
      {cameraMode === "walk" && (
        <div className="absolute bottom-3 right-3 z-20 bg-slate-900/92 backdrop-blur-md p-2.5 rounded-xl border border-orange-500/40 shadow-lg flex flex-col items-center gap-1.5 max-w-[260px]">
          <span className="text-[9px] font-mono text-orange-300 uppercase">Hold W/A/S/D or Arrows • Drag to Look 360°</span>
          <div className="flex items-center gap-1.5">
            <div className="flex flex-col items-center gap-1">
              <Button
                size="sm"
                variant="secondary"
                className="h-7 w-9 p-0 bg-slate-800 hover:bg-orange-500 hover:text-white text-xs"
                onClick={() => setWalkStep((w) => ({ forward: 1.0, right: 0, up: 0, nonce: w.nonce + 1 }))}
                title="Walk Forward (W / ↑)"
              >
                ↑
              </Button>
              <div className="flex items-center gap-1">
                <Button
                  size="sm"
                  variant="secondary"
                  className="h-7 w-9 p-0 bg-slate-800 hover:bg-orange-500 hover:text-white text-xs"
                  onClick={() => setWalkStep((w) => ({ forward: 0, right: -1.0, up: 0, nonce: w.nonce + 1 }))}
                  title="Step Left (A / ←)"
                >
                  ←
                </Button>
                <Button
                  size="sm"
                  variant="secondary"
                  className="h-7 w-9 p-0 bg-slate-800 hover:bg-orange-500 hover:text-white text-xs"
                  onClick={() => setWalkStep((w) => ({ forward: -1.0, right: 0, up: 0, nonce: w.nonce + 1 }))}
                  title="Walk Backward (S / ↓)"
                >
                  ↓
                </Button>
                <Button
                  size="sm"
                  variant="secondary"
                  className="h-7 w-9 p-0 bg-slate-800 hover:bg-orange-500 hover:text-white text-xs"
                  onClick={() => setWalkStep((w) => ({ forward: 0, right: 1.0, up: 0, nonce: w.nonce + 1 }))}
                  title="Step Right (D / →)"
                >
                  →
                </Button>
              </div>
            </div>
            {/* Climb Up / Down Stairs Controls */}
            <div className="flex flex-col gap-1 border-l border-slate-700 pl-1.5">
              <Button
                size="sm"
                variant="secondary"
                className="h-7 px-2 bg-slate-800 hover:bg-cyan-500 hover:text-slate-950 text-[10px] font-semibold"
                onClick={() => setWalkStep((w) => ({ forward: 0, right: 0, up: 3.05, nonce: w.nonce + 1 }))}
                title="Climb Upstairs (+1 Floor)"
              >
                Upstairs ↑
              </Button>
              <Button
                size="sm"
                variant="secondary"
                className="h-7 px-2 bg-slate-800 hover:bg-cyan-500 hover:text-slate-950 text-[10px] font-semibold"
                onClick={() => setWalkStep((w) => ({ forward: 0, right: 0, up: -3.05, nonce: w.nonce + 1 }))}
                title="Go Downstairs (-1 Floor)"
              >
                Down ↓
              </Button>
            </div>
          </div>
          {/* Quick Room Teleport Pills */}
          <div className="flex flex-wrap justify-center gap-1 pt-1 border-t border-slate-800 w-full">
            <button
              type="button"
              onClick={() => setTeleportTarget({ x: 0, y: 0, z: span * 0.48, nonce: Date.now() })}
              className="px-1.5 py-0.5 rounded bg-emerald-500/20 text-emerald-300 text-[9px] font-semibold hover:bg-emerald-500/30"
            >
              Outside Yard
            </button>
            {quickWalkRooms.slice(0, 5).map((qr, i) => (
              <button
                key={i}
                type="button"
                onClick={() => setTeleportTarget({ x: qr.x, y: qr.y, z: qr.z, nonce: Date.now() })}
                className="px-1.5 py-0.5 rounded bg-slate-800 text-slate-200 text-[9px] hover:bg-orange-500 hover:text-white truncate max-w-[95px]"
              >
                {qr.label}
              </button>
            ))}
          </div>
        </div>
      )}

      {/* 3D Sunlit / Evening Architectural Canvas */}
      <WebGLErrorBoundary>
        <Canvas shadows gl={{ preserveDrawingBuffer: true, antialias: true }} camera={{ fov: 42, near: 0.1, far: 300 }}>
          <color attach="background" args={[lightMood === "daylight" ? "#d5e4cc" : "#0f172a"]} />
          <ambientLight intensity={lightMood === "daylight" ? 0.72 : 0.35} />
          <directionalLight
            position={[18, 28, 16]}
            intensity={lightMood === "daylight" ? 1.2 : 0.75}
            color={lightMood === "daylight" ? "#fffbeb" : "#93c5fd"}
            castShadow
            shadow-mapSize={[1024, 1024]}
          />
          <directionalLight position={[-15, 18, -12]} intensity={0.4} />

          <CameraController
            mode={cameraMode}
            span={span}
            resetNonce={resetNonce}
            zoomDelta={zoomDelta}
            walkStep={walkStep}
            teleportTarget={teleportTarget}
            stairZones={stairZones}
          />

          <DollhouseScene
            data={data}
            selectedFloorIndex={selectedFloorIndex}
            explodedMode={explodedMode}
            showLabels={showLabels}
            showRoof={showRoof}
            balconyRailingStyle={resolvedRailing}
            eliaLandscape={eliaLandscape}
            solarEnabled={solarEnabled}
            solarRoofSide={solarRoofSide}
            lightMood={lightMood}
            showCar={showCar}
          />
          {(eliaLandscape || solarEnabled) && (
            <mesh position={[solarRoofSide === "east" ? 24 : solarRoofSide === "west" ? -24 : 14, 24, solarRoofSide === "north" ? -22 : 22]}>
              <sphereGeometry args={[1.8, 24, 24]} />
              <meshStandardMaterial
                color={lightMood === "daylight" ? "#fde047" : "#e2e8f0"}
                emissive={lightMood === "daylight" ? "#facc15" : "#cbd5e1"}
                emissiveIntensity={lightMood === "daylight" ? 1.5 : 0.9}
              />
            </mesh>
          )}
        </Canvas>
      </WebGLErrorBoundary>
    </div>
  );
};
