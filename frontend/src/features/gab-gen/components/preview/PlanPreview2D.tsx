"use client";

import React, { useState, useMemo, useRef } from 'react';
import { ZoomIn, ZoomOut, RotateCcw, Compass, Layers, Maximize2, Palette } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { GabGenMasterJson, Point2D, FloorPlan } from '../../types';

export interface PaletteDropItem {
  kind: 'room' | 'door' | 'window';
  roomType?: string;
  label: string;
  defaultW?: number;
  defaultL?: number;
}

interface PlanPreview2DProps {
  data: GabGenMasterJson | null;
  selectedFloorIndex: number | 'all';
  balconyRailingStyle?: 'concrete' | 'glass' | 'iron';
  selectedRoomId?: string | null;
  selectedDoorId?: string | null;
  selectedWindowId?: string | null;
  activePaletteDrag?: PaletteDropItem | null;
  onSelectRoom?: (roomId: string | null) => void;
  onSelectDoor?: (doorId: string | null) => void;
  onSelectWindow?: (windowId: string | null) => void;
  onCommitRoomPolygon?: (roomId: string, floorId: string, newPoly: Point2D[]) => void;
  onCommitDoorMove?: (doorId: string, floorId: string, pos: Point2D, widthM: number, swingDirection?: string) => void;
  onCommitWindowMove?: (windowId: string, floorId: string, pos: Point2D, widthM: number, heightM: number) => void;
  onDropPaletteItem?: (item: PaletteDropItem, pos: Point2D, floorId: string) => void;
}

type CadTheme = 'blueprint' | 'dark' | 'paper';

export const PlanPreview2D: React.FC<PlanPreview2DProps> = ({
  data,
  selectedFloorIndex,
  balconyRailingStyle,
  selectedRoomId,
  selectedDoorId,
  selectedWindowId,
  activePaletteDrag,
  onSelectRoom,
  onSelectDoor,
  onSelectWindow,
  onCommitRoomPolygon,
  onCommitDoorMove,
  onCommitWindowMove,
  onDropPaletteItem,
}) => {
  const svgRef = useRef<SVGSVGElement | null>(null);
  const [zoom, setZoom] = useState(1);
  const [pan, setPan] = useState({ x: 0, y: 0 });
  const [isDragging, setIsDragging] = useState(false);
  const [dragStart, setDragStart] = useState({ x: 0, y: 0 });
  const [isDropHover, setIsDropHover] = useState(false);
  const [dropPreview, setDropPreview] = useState<{
    pos: Point2D;
    wallAxis: 'horizontal' | 'vertical';
  } | null>(null);

  // Interactive CAD element drag state (move room, resize room wall/corner, drag door, drag window)
  const [cadDrag, setCadDrag] = useState<{
    mode: 'move-room' | 'resize-room' | 'move-door' | 'move-window';
    id: string;
    floorId: string;
    handle?: 'n' | 's' | 'e' | 'w' | 'ne' | 'nw' | 'se' | 'sw';
    startMetric: Point2D;
    origPoly?: Point2D[];
    livePoly?: Point2D[];
    livePos?: Point2D;
    liveWallAxis?: 'horizontal' | 'vertical';
    widthM?: number;
    heightM?: number;
    moved: boolean;
  } | null>(null);

  // 3 Authoritative Projections for Component 1:
  // - 'plan': සැලැස්ම (Floor Plan)
  // - 'front': ඉදිරි පෙනුම (Front Elevation)
  // - 'side': පැති පෙනුම (Side Elevation)
  const [viewMode, setViewMode] = useState<'plan' | 'front' | 'side'>('plan');
  const [theme, setTheme] = useState<CadTheme>('blueprint');
  const [showLand, setShowLand] = useState(true);
  const [showBuildable, setShowBuildable] = useState(true);
  const [showDimensions, setShowDimensions] = useState(true);
  const [showLabels, setShowLabels] = useState(true);
  const [showGrid, setShowGrid] = useState(true);

  const floors = data?.floor_plan?.floors || [];
  const activeFloor = selectedFloorIndex === 'all'
    ? (floors[0] || null)
    : (floors.find((f) => f.floor_index === selectedFloorIndex) || null);

  // Compute column points (corners of all room polygons) - Hook must be called unconditionally
  const structuralColumns = useMemo(() => {
    if (!activeFloor) return [];
    const corners: { x: number; y: number }[] = [];
    const seen = new Set<string>();

    activeFloor.rooms.forEach((rm) => {
      rm.polygon?.forEach((pt) => {
        const key = `${pt.x.toFixed(2)},${pt.y.toFixed(2)}`;
        if (!seen.has(key)) {
          seen.add(key);
          corners.push(pt);
        }
      });
    });
    return corners;
  }, [activeFloor]);

  if (!data) {
    return (
      <div className="h-[520px] flex items-center justify-center text-muted-foreground text-xs bg-slate-950 rounded-xl border border-border">
        No blueprint data generated yet. Click &quot;Generate Blueprint&quot; to begin.
      </div>
    );
  }

  const landPoly = data.land_info?.source_land_polygon || [];
  const buildablePoly = data.buildable_footprint?.polygon || [];

  // Active floors to render
  const isMultiFloor = floors.length > 1;

  // Compute canonical bounding box
  const allPts: Point2D[] = [...landPoly, ...buildablePoly];
  if (activeFloor) {
    activeFloor.rooms.forEach((r) => allPts.push(...r.polygon));
  }

  const minX = allPts.length > 0 ? Math.min(...allPts.map((p) => p.x)) : 0;
  const maxX = allPts.length > 0 ? Math.max(...allPts.map((p) => p.x)) : 20;
  const minY = allPts.length > 0 ? Math.min(...allPts.map((p) => p.y)) : 0;
  const maxY = allPts.length > 0 ? Math.max(...allPts.map((p) => p.y)) : 20;

  const width = Math.max(1, maxX - minX);
  const height = Math.max(1, maxY - minY);
  const padding = 5;

  // Elevation Heights
  const floorHeight = 3.0;
  const plinthHeight = 0.45;
  const totalLevels = Math.max(1, floors.length);
  const topWallZ = plinthHeight + totalLevels * floorHeight;
  const roofHeight = data.roof_geometry?.max_height_m || 1.6;
  const totalBuildingHeight = topWallZ + roofHeight;
  const roofType = data.roof_geometry?.roof_type || 'gable';

  // SVG Coordinate ViewBoxes
  const viewBox = viewMode === 'plan'
    ? `${minX - padding} ${-(maxY + padding)} ${width + padding * 2} ${height + padding * 2}`
    : viewMode === 'front'
    ? `${minX - padding} -${totalBuildingHeight + 2.5} ${width + padding * 2} ${totalBuildingHeight + 4.5}`
    : `${minY - padding} -${totalBuildingHeight + 2.5} ${height + padding * 2} ${totalBuildingHeight + 4.5}`;

  // Theme styling definitions
  const themeStyles = {
    blueprint: {
      bg: 'bg-[#091b2e]',
      gridStroke: 'rgba(56, 189, 248, 0.08)',
      wallStroke: '#38bdf8',
      wallFill: 'rgba(14, 116, 144, 0.25)',
      innerWallStroke: '#0284c7',
      dimLine: '#0ea5e9',
      dimText: '#7dd3fc',
      labelPrimary: '#f8fafc',
      labelSecondary: '#93c5fd',
      columnFill: '#38bdf8',
      doorStroke: '#34d399',
      windowStroke: '#38bdf8',
      titleBlockBg: 'rgba(15, 23, 42, 0.92)',
      titleBlockBorder: '#0284c7',
    },
    dark: {
      bg: 'bg-[#0b0f17]',
      gridStroke: 'rgba(255, 255, 255, 0.05)',
      wallStroke: '#f1f5f9',
      wallFill: 'rgba(30, 41, 59, 0.45)',
      innerWallStroke: '#94a3b8',
      dimLine: '#64748b',
      dimText: '#cbd5e1',
      labelPrimary: '#ffffff',
      labelSecondary: '#94a3b8',
      columnFill: '#ffffff',
      doorStroke: '#10b981',
      windowStroke: '#38bdf8',
      titleBlockBg: 'rgba(15, 23, 42, 0.95)',
      titleBlockBorder: '#334155',
    },
    paper: {
      bg: 'bg-[#fcfbf9]',
      gridStroke: 'rgba(0, 0, 0, 0.05)',
      wallStroke: '#0f172a',
      wallFill: 'rgba(226, 232, 240, 0.65)',
      innerWallStroke: '#334155',
      dimLine: '#475569',
      dimText: '#0f172a',
      labelPrimary: '#020617',
      labelSecondary: '#475569',
      columnFill: '#0f172a',
      doorStroke: '#059669',
      windowStroke: '#0284c7',
      titleBlockBg: 'rgba(255, 255, 255, 0.96)',
      titleBlockBorder: '#cbd5e1',
    },
  }[theme];

  // Convert screen client coordinates into exact canonical metric (x, y) coordinates
  const clientToMetric = (clientX: number, clientY: number): Point2D | null => {
    const svg = svgRef.current;
    if (!svg) return null;
    const ctm = svg.getScreenCTM();
    if (!ctm) return null;
    const pt = svg.createSVGPoint();
    pt.x = clientX;
    pt.y = clientY;
    const svgPt = pt.matrixTransform(ctm.inverse());
    return { x: Math.round(svgPt.x * 20) / 20, y: Math.round(-svgPt.y * 20) / 20 }; // 0.05m (5cm) precision
  };

  // Snap a point onto the nearest wall segment for live door/window dragging & return live wall axis
  const snapToNearestWallInfo = (
    pt: Point2D,
    exteriorOnly: boolean
  ): { pos: Point2D; wallAxis: 'horizontal' | 'vertical' } => {
    if (!activeFloor?.walls?.length) return { pos: pt, wallAxis: 'horizontal' };
    let walls = activeFloor.walls.filter((w) => !exteriorOnly || w.wall_type === 'exterior');
    if (walls.length === 0) walls = activeFloor.walls;
    let bestPt = pt;
    let bestAxis: 'horizontal' | 'vertical' = 'horizontal';
    let bestD = Infinity;
    for (const w of walls) {
      const ax = w.start.x, ay = w.start.y;
      const bx = w.end.x, by = w.end.y;
      const vx = bx - ax, vy = by - ay;
      const lenSq = vx * vx + vy * vy;
      if (lenSq < 0.25) continue;
      const len = Math.sqrt(lenSq);
      const margin = Math.min(0.35, len * 0.25) / len;
      let t = ((pt.x - ax) * vx + (pt.y - ay) * vy) / lenSq;
      t = Math.max(margin, Math.min(1 - margin, t));
      const px = ax + t * vx;
      const py = ay + t * vy;
      const d = Math.hypot(pt.x - px, pt.y - py);
      if (d < bestD) {
        bestD = d;
        bestPt = { x: Math.round(px * 100) / 100, y: Math.round(py * 100) / 100 };
        bestAxis = Math.abs(vx) >= Math.abs(vy) ? 'horizontal' : 'vertical';
      }
    }
    return bestD <= 3.2 ? { pos: bestPt, wallAxis: bestAxis } : { pos: pt, wallAxis: bestAxis };
  };

  // Mouse pan & CAD element drag handlers
  const handleMouseDown = (e: React.MouseEvent) => {
    if (cadDrag) return;
    setIsDragging(true);
    setDragStart({ x: e.clientX - pan.x, y: e.clientY - pan.y });
  };

  const handleMouseMove = (e: React.MouseEvent) => {
    if (cadDrag) {
      const cur = clientToMetric(e.clientX, e.clientY);
      if (!cur) return;
      const dx = Math.round((cur.x - cadDrag.startMetric.x) * 20) / 20;
      const dy = Math.round((cur.y - cadDrag.startMetric.y) * 20) / 20;
      const hasMoved = cadDrag.moved || Math.abs(dx) >= 0.05 || Math.abs(dy) >= 0.05;

      if (cadDrag.mode === 'move-room' && cadDrag.origPoly) {
        const nextPoly = cadDrag.origPoly.map((p) => ({
          x: Math.round((p.x + dx) * 100) / 100,
          y: Math.round((p.y + dy) * 100) / 100,
        }));
        setCadDrag({ ...cadDrag, livePoly: nextPoly, moved: hasMoved });
      } else if (cadDrag.mode === 'resize-room' && cadDrag.origPoly && cadDrag.handle) {
        const xs = cadDrag.origPoly.map((p) => p.x);
        const ys = cadDrag.origPoly.map((p) => p.y);
        let rMinX = Math.min(...xs), rMaxX = Math.max(...xs);
        let rMinY = Math.min(...ys), rMaxY = Math.max(...ys);
        const h = cadDrag.handle;
        if (h.includes('w')) rMinX = Math.min(rMaxX - 1.2, Math.round((rMinX + dx) * 10) / 10);
        if (h.includes('e')) rMaxX = Math.max(rMinX + 1.2, Math.round((rMaxX + dx) * 10) / 10);
        if (h.includes('s')) rMinY = Math.min(rMaxY - 1.2, Math.round((rMinY + dy) * 10) / 10);
        if (h.includes('n')) rMaxY = Math.max(rMinY + 1.2, Math.round((rMaxY + dy) * 10) / 10);
        const nextPoly: Point2D[] = [
          { x: rMinX, y: rMinY },
          { x: rMaxX, y: rMinY },
          { x: rMaxX, y: rMaxY },
          { x: rMinX, y: rMaxY },
        ];
        setCadDrag({ ...cadDrag, livePoly: nextPoly, moved: hasMoved });
      } else if (cadDrag.mode === 'move-door') {
        const snapped = snapToNearestWallInfo(cur, false);
        setCadDrag({
          ...cadDrag,
          livePos: snapped.pos,
          liveWallAxis: snapped.wallAxis,
          moved: hasMoved || Math.hypot(snapped.pos.x - cadDrag.startMetric.x, snapped.pos.y - cadDrag.startMetric.y) >= 0.05,
        });
      } else if (cadDrag.mode === 'move-window') {
        const snapped = snapToNearestWallInfo(cur, true);
        setCadDrag({
          ...cadDrag,
          livePos: snapped.pos,
          liveWallAxis: snapped.wallAxis,
          moved: hasMoved || Math.hypot(snapped.pos.x - cadDrag.startMetric.x, snapped.pos.y - cadDrag.startMetric.y) >= 0.05,
        });
      }
      return;
    }

    if (isDragging) {
      setPan({ x: e.clientX - dragStart.x, y: e.clientY - dragStart.y });
    }
  };

  const handleMouseUp = () => {
    if (cadDrag) {
      const drag = cadDrag;
      setCadDrag(null);
      if (drag.moved) {
        if ((drag.mode === 'move-room' || drag.mode === 'resize-room') && drag.livePoly && onCommitRoomPolygon) {
          onCommitRoomPolygon(drag.id, drag.floorId, drag.livePoly);
        } else if (drag.mode === 'move-door' && drag.livePos && onCommitDoorMove) {
          onCommitDoorMove(drag.id, drag.floorId, drag.livePos, drag.widthM || 0.9);
        } else if (drag.mode === 'move-window' && drag.livePos && onCommitWindowMove) {
          onCommitWindowMove(drag.id, drag.floorId, drag.livePos, drag.widthM || 1.2, drag.heightM || 1.2);
        }
      }
      return;
    }
    setIsDragging(false);
  };

  const handleCanvasDragOver = (e: React.DragEvent) => {
    if (viewMode !== 'plan') return;
    e.preventDefault();
    e.dataTransfer.dropEffect = 'copy';
    if (!isDropHover) setIsDropHover(true);
    const cur = clientToMetric(e.clientX, e.clientY);
    if (cur) {
      if (activePaletteDrag?.kind === 'door') {
        setDropPreview(snapToNearestWallInfo(cur, false));
      } else if (activePaletteDrag?.kind === 'window') {
        setDropPreview(snapToNearestWallInfo(cur, true));
      } else {
        setDropPreview({ pos: cur, wallAxis: 'horizontal' });
      }
    }
  };

  const handleCanvasDrop = (e: React.DragEvent) => {
    e.preventDefault();
    setIsDropHover(false);
    setDropPreview(null);
    if (viewMode !== 'plan' || !activeFloor || !onDropPaletteItem) return;
    const raw =
      e.dataTransfer.getData('application/gab-cad-item') ||
      e.dataTransfer.getData('text/plain');
    const parsedItem: PaletteDropItem | null = (() => {
      if (raw) {
        try {
          return JSON.parse(raw);
        } catch {
          return activePaletteDrag || null;
        }
      }
      return activePaletteDrag || null;
    })();
    if (!parsedItem) return;
    const dropMetric = clientToMetric(e.clientX, e.clientY);
    if (dropMetric) {
      const finalPos =
        parsedItem.kind === 'door'
          ? snapToNearestWallInfo(dropMetric, false).pos
          : parsedItem.kind === 'window'
          ? snapToNearestWallInfo(dropMetric, true).pos
          : dropMetric;
      onDropPaletteItem(parsedItem, finalPos, activeFloor.floor_id);
    }
  };


  return (
    <div className={`w-full ${themeStyles.bg} rounded-xl overflow-hidden border border-border flex flex-col select-none transition-colors duration-200`}>
      {/* ── Drawing Canvas Viewport (100% unobstructed view) ──────────────── */}
      <div className="relative w-full h-[520px] overflow-hidden">
        {/* ── SVG Drafting Viewport ─────────────────────────────────────── */}
        <div
          className={`w-full h-full ${cadDrag ? 'cursor-move' : 'cursor-grab active:cursor-grabbing'} flex items-center justify-center ${isDropHover ? 'ring-2 ring-inset ring-cyan-400 bg-cyan-500/5' : ''}`}
          onMouseDown={handleMouseDown}
          onMouseMove={handleMouseMove}
          onMouseUp={handleMouseUp}
          onMouseLeave={() => { handleMouseUp(); setIsDropHover(false); }}
          onDragOver={handleCanvasDragOver}
          onDragLeave={() => setIsDropHover(false)}
          onDrop={handleCanvasDrop}
          onClick={() => {
            if (!cadDrag) {
              onSelectRoom?.(null);
              onSelectDoor?.(null);
              onSelectWindow?.(null);
            }
          }}
        >
        <svg
          ref={svgRef}
          viewBox={viewBox}
          className="w-full h-full transition-transform duration-75"
          style={{
            transform: `translate(${pan.x}px, ${pan.y}px) scale(${zoom})`,
            transformOrigin: 'center center',
          }}
        >
          <defs>
            {/* Architectural Grid pattern */}
            <pattern id="cad-grid-major" width="5" height="5" patternUnits="userSpaceOnUse">
              <path d="M 5 0 L 0 0 0 5" fill="none" stroke={themeStyles.gridStroke} strokeWidth="0.12" />
            </pattern>
            <pattern id="cad-grid-minor" width="1" height="1" patternUnits="userSpaceOnUse">
              <path d="M 1 0 L 0 0 0 1" fill="none" stroke={themeStyles.gridStroke} strokeWidth="0.04" />
            </pattern>

            {/* Earth hatching for ground section */}
            <pattern id="earth-hatch" width="1.2" height="1.2" patternTransform="rotate(45 0 0)" patternUnits="userSpaceOnUse">
              <line x1="0" y1="0" x2="0" y2="1.2" stroke="#475569" strokeWidth="0.1" />
            </pattern>

            {/* Concrete / Wall masonry hatching */}
            <pattern id="wall-hatch" width="0.8" height="0.8" patternTransform="rotate(45 0 0)" patternUnits="userSpaceOnUse">
              <line x1="0" y1="0" x2="0" y2="0.8" stroke={themeStyles.wallStroke} strokeWidth="0.05" strokeOpacity="0.3" />
            </pattern>
          </defs>

          {/* Background Grid */}
          {showGrid && (
            <>
              <rect
                x={minX - padding * 3}
                y={-(maxY + padding * 3)}
                width={width + padding * 6}
                height={height + padding * 6}
                fill="url(#cad-grid-minor)"
              />
              <rect
                x={minX - padding * 3}
                y={-(maxY + padding * 3)}
                width={width + padding * 6}
                height={height + padding * 6}
                fill="url(#cad-grid-major)"
              />
            </>
          )}

          {/* ============================================================= */}
          {/* 1. PLAN VIEW (සැලැස්ම)                                        */}
          {/* ============================================================= */}
          {viewMode === 'plan' && (
            <g id="architectural-plan">
              {/* 1.1 Legal Land Boundary Polygon */}
              {showLand && landPoly.length > 2 && (
                <g id="land-boundary">
                  <polygon
                    points={landPoly.map((p) => `${p.x},${-p.y}`).join(' ')}
                    fill="none"
                    stroke="#3b82f6"
                    strokeWidth="0.18"
                    strokeDasharray="0.6, 0.3"
                  />
                  {/* Boundary Corner Pegs */}
                  {landPoly.map((p, idx) => (
                    <circle key={`peg_${idx}`} cx={p.x} cy={-p.y} r="0.16" fill="#3b82f6" stroke="#ffffff" strokeWidth="0.04" />
                  ))}
                  {/* Legal boundary title */}
                  <text
                    x={landPoly[0].x}
                    y={-landPoly[0].y - 0.4}
                    fontSize="0.32"
                    fill="#3b82f6"
                    className="font-mono font-bold"
                  >
                    SURVEY BOUNDARY (Deed Scale)
                  </text>
                </g>
              )}

              {/* 1.2 Buildable Footprint Setback Line & Open Setback Yard Label */}
              {showBuildable && buildablePoly.length > 2 && (
                <g id="setback-envelope">
                  <polygon
                    points={buildablePoly.map((p) => `${p.x},${-p.y}`).join(' ')}
                    fill="rgba(16, 185, 129, 0.04)"
                    stroke="#10b981"
                    strokeWidth="0.12"
                    strokeDasharray="0.4, 0.2"
                  />
                  {showLabels && (
                    <text
                      x={buildablePoly[0].x + 0.3}
                      y={-buildablePoly[0].y + 0.45}
                      fontSize="0.24"
                      fill="#10b981"
                      className="font-mono font-semibold pointer-events-none"
                    >
                      UDA SETBACK LINE • OPEN PERIMETER YARD
                    </text>
                  )}
                </g>
              )}

              {/* 1.25 Ground-Floor 0.70m Concrete Plinth Protection Apron around House Perimeter (ge watema eliye kotasa) */}
              {activeFloor && activeFloor.rooms.length > 0 && (activeFloor.floor_index ?? 0) === 0 && (() => {
                const fPts = activeFloor.rooms.flatMap((r) => r.polygon || []);
                if (fPts.length < 3) return null;
                const hx1 = Math.min(...fPts.map((p) => p.x));
                const hx2 = Math.max(...fPts.map((p) => p.x));
                const hy1 = Math.min(...fPts.map((p) => p.y));
                const hy2 = Math.max(...fPts.map((p) => p.y));
                const ap = 0.65;
                return (
                  <g className="pointer-events-none" opacity="0.78">
                    <rect
                      x={hx1 - ap}
                      y={-(hy2 + ap)}
                      width={hx2 - hx1 + ap * 2}
                      height={hy2 - hy1 + ap * 2}
                      rx="0.12"
                      fill="rgba(148, 163, 184, 0.10)"
                      stroke="#94a3b8"
                      strokeWidth="0.07"
                      strokeDasharray="0.28, 0.16"
                    />
                    {showLabels && (
                      <text
                        x={(hx1 + hx2) / 2}
                        y={-(hy2 + ap) - 0.18}
                        fontSize="0.22"
                        fill="#94a3b8"
                        textAnchor="middle"
                        className="font-mono"
                      >
                        EXTERIOR PLINTH APRON (0.65m PERIMETER WALKWAY)
                      </text>
                    )}
                  </g>
                );
              })()}

              {/* 1.3 Double-Line Architectural Wall Hatching & Interactive Drag-and-Drop Rooms */}
              {activeFloor &&
                activeFloor.rooms.map((rm) => {
                  const isSelected = selectedRoomId === rm.room_id;
                  const isDraggingThisRoom =
                    cadDrag && (cadDrag.mode === 'move-room' || cadDrag.mode === 'resize-room') && cadDrag.id === rm.room_id;
                  const polyPts = isDraggingThisRoom && cadDrag.livePoly ? cadDrag.livePoly : rm.polygon;
                  const xs = polyPts.map((p) => p.x);
                  const ys = polyPts.map((p) => p.y);
                  const rMinX = Math.min(...xs), rMaxX = Math.max(...xs);
                  const rMinY = Math.min(...ys), rMaxY = Math.max(...ys);
                  const rW = Math.max(0.1, rMaxX - rMinX);
                  const rL = Math.max(0.1, rMaxY - rMinY);
                  const rCx = (rMinX + rMaxX) / 2;
                  const rCy = (rMinY + rMaxY) / 2;
                  const liveArea = isDraggingThisRoom ? rW * rL : rm.area;

                  return (
                    <g
                      key={rm.room_id}
                      onMouseDown={(e) => {
                        if (viewMode !== 'plan') return;
                        e.stopPropagation();
                        onSelectDoor?.(null);
                        onSelectWindow?.(null);
                        onSelectRoom?.(rm.room_id);
                        if (!rm.is_structural_stair && onCommitRoomPolygon) {
                          const startM = clientToMetric(e.clientX, e.clientY);
                          if (startM) {
                            setCadDrag({
                              mode: 'move-room',
                              id: rm.room_id,
                              floorId: rm.floor_id || activeFloor.floor_id,
                              startMetric: startM,
                              origPoly: rm.polygon,
                              livePoly: rm.polygon,
                              moved: false,
                            });
                          }
                        }
                      }}
                      onClick={(e) => e.stopPropagation()}
                      className={rm.is_structural_stair ? 'cursor-pointer' : 'cursor-move'}
                    >
                      {/* Room boundary fill */}
                      <polygon
                        points={polyPts.map((p) => `${p.x},${-p.y}`).join(' ')}
                        fill={
                          isDraggingThisRoom
                            ? 'rgba(34, 211, 238, 0.35)'
                            : isSelected
                            ? 'rgba(236, 72, 153, 0.35)'
                            : (rm as any).geometry_origin === 'user_added'
                            ? 'rgba(16, 185, 129, 0.28)'
                            : rm.is_structural_stair
                            ? 'rgba(234, 179, 8, 0.2)'
                            : themeStyles.wallFill
                        }
                        stroke={
                          isDraggingThisRoom
                            ? '#22d3ee'
                            : isSelected
                            ? '#ec4899'
                            : (rm as any).geometry_origin === 'user_added'
                            ? '#10b981'
                            : themeStyles.wallStroke
                        }
                        strokeWidth={isSelected || isDraggingThisRoom || (rm as any).geometry_origin === 'user_added' ? '0.28' : '0.18'}
                        strokeLinejoin="miter"
                      />

                      {/* Staircase Treads Graphic if stair core */}
                      {rm.is_structural_stair && (
                        <g className="pointer-events-none">
                          {Array.from({ length: 9 }).map((_, i) => {
                            const stepY = rMinY + (rL / 10) * (i + 1);
                            return (
                              <line
                                key={`stair_tread_${i}`}
                                x1={rMinX}
                                y1={-stepY}
                                x2={rMaxX}
                                y2={-stepY}
                                stroke="#eab308"
                                strokeWidth="0.08"
                                strokeDasharray="0.2, 0.1"
                              />
                            );
                          })}
                          <line x1={rCx} y1={-rMinY - 0.2} x2={rCx} y2={-rMaxY + 0.2} stroke="#fde047" strokeWidth="0.07" />
                          <text
                            x={rCx}
                            y={-rCy - 0.2}
                            fontSize="0.28"
                            fill="#fef08a"
                            textAnchor="middle"
                            className="font-bold pointer-events-none"
                          >
                            UP ↑
                          </text>
                        </g>
                      )}

                      {/* Standard ISO 128 Architectural Wet-Core Symbols (Bathroom: WC + Basin + Shower Cross) */}
                      {(rm.type?.toLowerCase().includes('bath') || rm.type?.toLowerCase().includes('toilet')) && rW >= 1.2 && rL >= 1.2 && (
                        <g className="pointer-events-none" opacity="0.72">
                          {/* WC Cistern + Bowl */}
                          <rect x={rMinX + 0.14} y={-rMaxY + 0.14} width="0.42" height="0.16" fill="none" stroke="#38bdf8" strokeWidth="0.05" />
                          <ellipse cx={rMinX + 0.35} cy={-rMaxY + 0.48} rx="0.18" ry="0.22" fill="none" stroke="#38bdf8" strokeWidth="0.05" />
                          {/* Washbasin */}
                          <rect x={rMaxX - 0.56} y={-rMaxY + 0.12} width="0.44" height="0.32" rx="0.08" fill="none" stroke="#38bdf8" strokeWidth="0.05" />
                          <circle cx={rMaxX - 0.34} cy={-rMaxY + 0.28} r="0.05" fill="#38bdf8" />
                          {/* Shower Tray with Floor Drain Cross */}
                          <rect x={rMinX + 0.12} y={-rMinY - 0.85} width="0.75" height="0.75" fill="none" stroke="#38bdf8" strokeWidth="0.045" strokeDasharray="0.12, 0.08" />
                          <line x1={rMinX + 0.12} y1={-rMinY - 0.85} x2={rMinX + 0.87} y2={-rMinY - 0.1} stroke="#38bdf8" strokeWidth="0.035" />
                          <line x1={rMinX + 0.87} y1={-rMinY - 0.85} x2={rMinX + 0.12} y2={-rMinY - 0.1} stroke="#38bdf8" strokeWidth="0.035" />
                        </g>
                      )}

                      {/* Standard Architectural Kitchen Wet-Core Symbol (Counter Line + Double Sink) */}
                      {rm.type?.toLowerCase().includes('kitchen') && rW >= 1.8 && rL >= 1.8 && (
                        <g className="pointer-events-none" opacity="0.72">
                          <rect x={rMinX + 0.08} y={-rMaxY + 0.08} width={rW - 0.16} height="0.58" fill="none" stroke="#fbbf24" strokeWidth="0.05" />
                          {/* Double Sink Basin */}
                          <rect x={rCx - 0.48} y={-rMaxY + 0.16} width="0.42" height="0.38" rx="0.05" fill="none" stroke="#38bdf8" strokeWidth="0.045" />
                          <rect x={rCx + 0.04} y={-rMaxY + 0.16} width="0.42" height="0.38" rx="0.05" fill="none" stroke="#38bdf8" strokeWidth="0.045" />
                          <circle cx={rCx - 0.27} cy={-rMaxY + 0.35} r="0.04" fill="#38bdf8" />
                          <circle cx={rCx + 0.25} cy={-rMaxY + 0.35} r="0.04" fill="#38bdf8" />
                        </g>
                      )}

                      {/* Architectural Open Balcony Railing (Concrete / Glass / Iron) & Front Verandah (Isthoppuwa) */}
                      {(rm.type?.toLowerCase().includes('balcony') || rm.type?.toLowerCase().includes('verandah') || rm.type?.toLowerCase().includes('porch')) && (
                        <g className="pointer-events-none" opacity="0.88">
                          {rm.type?.toLowerCase().includes('balcony') ? (() => {
                            const rStyle = balconyRailingStyle || (data?.floor_plan as any)?.balcony_railing_style || 'concrete';
                            const rCol = rStyle === 'glass' ? '#38bdf8' : rStyle === 'iron' ? '#f59e0b' : '#cbd5e1';
                            const rDash = rStyle === 'glass' ? '0.45, 0.08' : rStyle === 'iron' ? '0.09, 0.09' : undefined;
                            return (
                              <>
                                <rect
                                  x={rMinX + 0.06}
                                  y={-rMaxY + 0.06}
                                  width={Math.max(0.2, rW - 0.12)}
                                  height={Math.max(0.2, rL - 0.12)}
                                  fill="none"
                                  stroke={rCol}
                                  strokeWidth={rStyle === 'concrete' ? '0.13' : '0.09'}
                                  strokeDasharray={rDash}
                                />
                                {showLabels && (
                                  <text x={rCx} y={-rMinY - 0.18} fontSize="0.18" fill={rCol} textAnchor="middle" className="font-mono font-bold">
                                    OPEN BALCONY • {rStyle.toUpperCase()} RAILING
                                  </text>
                                )}
                              </>
                            );
                          })() : (
                            <line x1={rMinX + 0.12} y1={-rMinY - 0.12} x2={rMaxX - 0.12} y2={-rMinY - 0.12} stroke="#34d399" strokeWidth="0.08" strokeDasharray="0.24, 0.12" />
                          )}
                          {/* Verandah Pillars + 3 Front Entrance Steps on Ground Floor Isthoppuwa */}
                          {(rm.type?.toLowerCase().includes('verandah') || rm.type?.toLowerCase().includes('porch')) && (
                            <>
                              <rect x={rMinX + 0.06} y={-rMinY - 0.30} width="0.26" height="0.26" fill="#34d399" />
                              <rect x={rMaxX - 0.32} y={-rMinY - 0.30} width="0.26" height="0.26" fill="#34d399" />
                              {/* 3 Entry Steps outside Front Verandah */}
                              {[0.18, 0.38, 0.58].map((off, si) => (
                                <rect
                                  key={`vstep_${si}`}
                                  x={rCx - Math.min(0.85, rW * 0.32)}
                                  y={-rMinY + (off - 0.18)}
                                  width={Math.min(1.7, rW * 0.64)}
                                  height="0.18"
                                  fill="none"
                                  stroke="#34d399"
                                  strokeWidth="0.05"
                                />
                              ))}
                              <text x={rCx} y={-rMinY + 0.78} fontSize="0.22" fill="#34d399" textAnchor="middle" className="font-mono font-bold">
                                ↑ MAIN ENTRY STEPS
                              </text>
                            </>
                          )}
                        </g>
                      )}

                      {/* Attached Car Porch / Garage Architectural Vehicle Bay Symbol */}
                      {rm.type?.toLowerCase().includes('garage') && rW >= 2.2 && rL >= 2.5 && (
                        <g className="pointer-events-none" opacity="0.72">
                          <rect
                            x={rCx - Math.min(1.15, rW * 0.36)}
                            y={-rCy - Math.min(2.1, rL * 0.38)}
                            width={Math.min(2.3, rW * 0.72)}
                            height={Math.min(4.2, rL * 0.76)}
                            rx="0.28"
                            fill="none"
                            stroke="#38bdf8"
                            strokeWidth="0.06"
                            strokeDasharray="0.22, 0.12"
                          />
                          <text x={rCx} y={-rMinY + 0.45} fontSize="0.21" fill="#38bdf8" textAnchor="middle" className="font-mono font-bold">
                            ↑ OPEN VEHICLE PORTAL
                          </text>
                        </g>
                      )}

                      {/* Room Text Tags: Name, Dimensions, Area */}
                      {showLabels && (
                        <g className="pointer-events-none select-none">
                          <rect
                            x={rCx - 1.6}
                            y={-rCy - 0.75}
                            width="3.2"
                            height="1.5"
                            rx="0.15"
                            fill={theme === 'paper' ? 'rgba(255,255,255,0.85)' : 'rgba(15,23,42,0.85)'}
                            stroke={themeStyles.innerWallStroke}
                            strokeWidth="0.04"
                          />
                          <text
                            x={rCx}
                            y={-rCy - 0.35}
                            fontSize="0.34"
                            fill={(rm as any).geometry_origin === 'user_added' ? '#34d399' : themeStyles.labelPrimary}
                            textAnchor="middle"
                            fontWeight="700"
                            letterSpacing="0.03em"
                          >
                            {rm.name.toUpperCase()}{(rm as any).geometry_origin === 'user_added' ? ' ★' : ''}
                          </text>
                          <text
                            x={rCx}
                            y={-rCy + 0.05}
                            fontSize="0.27"
                            fill={themeStyles.labelSecondary}
                            textAnchor="middle"
                            className="font-mono"
                          >
                            {rW.toFixed(2)}m × {rL.toFixed(2)}m
                          </text>
                          <text
                            x={rCx}
                            y={-rCy + 0.45}
                            fontSize="0.25"
                            fill="#38bdf8"
                            textAnchor="middle"
                            className="font-mono font-bold"
                          >
                            {liveArea.toFixed(1)} m² ({(liveArea * 10.7639).toFixed(0)} sqft)
                          </text>
                        </g>
                      )}

                      {/* 8 Interactive CAD Wall & Corner Resize Handles when room is selected */}
                      {isSelected && !rm.is_structural_stair && onCommitRoomPolygon && (
                        <g>
                          {(
                            [
                              { h: 'nw', x: rMinX, y: -rMaxY, cur: 'nwse-resize' },
                              { h: 'ne', x: rMaxX, y: -rMaxY, cur: 'nesw-resize' },
                              { h: 'sw', x: rMinX, y: -rMinY, cur: 'nesw-resize' },
                              { h: 'se', x: rMaxX, y: -rMinY, cur: 'nwse-resize' },
                              { h: 'n', x: rCx, y: -rMaxY, cur: 'ns-resize' },
                              { h: 's', x: rCx, y: -rMinY, cur: 'ns-resize' },
                              { h: 'w', x: rMinX, y: -rCy, cur: 'ew-resize' },
                              { h: 'e', x: rMaxX, y: -rCy, cur: 'ew-resize' },
                            ] as const
                          ).map((hdl) => (
                            <rect
                              key={hdl.h}
                              x={hdl.x - 0.22}
                              y={hdl.y - 0.22}
                              width="0.44"
                              height="0.44"
                              rx="0.08"
                              fill="#ec4899"
                              stroke="#ffffff"
                              strokeWidth="0.06"
                              style={{ cursor: hdl.cur }}
                              onMouseDown={(e) => {
                                e.stopPropagation();
                                const startM = clientToMetric(e.clientX, e.clientY);
                                if (startM) {
                                  setCadDrag({
                                    mode: 'resize-room',
                                    id: rm.room_id,
                                    floorId: rm.floor_id || activeFloor.floor_id,
                                    handle: hdl.h,
                                    startMetric: startM,
                                    origPoly: rm.polygon,
                                    livePoly: rm.polygon,
                                    moved: false,
                                  });
                                }
                              }}
                            />
                          ))}
                        </g>
                      )}
                    </g>
                  );
                })}

              {/* 1.4 Architectural Wall Linework (Double Lines) */}
              {activeFloor &&
                activeFloor.walls.map((w) => (
                  <line
                    key={w.wall_id}
                    x1={w.start.x}
                    y1={-w.start.y}
                    x2={w.end.x}
                    y2={-w.end.y}
                    stroke={w.wall_type === 'exterior' ? themeStyles.wallStroke : themeStyles.innerWallStroke}
                    strokeWidth={w.wall_type === 'exterior' ? '0.24' : '0.14'}
                    strokeLinecap="square"
                  />
                ))}

              {/* 1.5 Structural Column Markers at Corners */}
              {structuralColumns.map((col, idx) => (
                <rect
                  key={`col_${idx}`}
                  x={col.x - 0.16}
                  y={-col.y - 0.16}
                  width="0.32"
                  height="0.32"
                  fill={themeStyles.columnFill}
                  stroke="#ffffff"
                  strokeWidth="0.04"
                />
              ))}

              {/* 1.6 Wall-Aligned Interactive Drag-and-Drop Swing Doors (Jambs + Leaf + 90° Arc + CAD Tag) */}
              {activeFloor &&
                activeFloor.doors &&
                activeFloor.doors.map((d, dIdx) => {
                  const r = (d as any).width_m ?? (d as any).width ?? 0.9;
                  const isDraggingDoor = cadDrag?.mode === 'move-door' && cadDrag.id === d.door_id;
                  const pos = isDraggingDoor && cadDrag.livePos ? cadDrag.livePos : d.position;
                  const dx = pos.x;
                  const dy = -pos.y;
                  const isMain = d.is_external_entrance;
                  const isBath = d.connected_space_ids?.some((id) => id.toLowerCase().includes('bath') || id.toLowerCase().includes('att'));
                  const doorCode = isMain ? 'D1' : isBath ? 'D3' : 'D2';
                  const isDoorSelected = selectedDoorId === d.door_id || isDraggingDoor;
                  const isVert = isDraggingDoor && cadDrag?.liveWallAxis
                    ? cadDrag.liveWallAxis === 'vertical'
                    : (d as any).wall_axis === 'vertical';
                  const flipSwing = (d as any).swing_direction === 'outward';
                  const isUserDoor = String(d.door_id || '').includes('_U');
                  const strokeCol = isDoorSelected ? '#f43f5e' : isUserDoor ? '#a3e635' : isMain ? '#22c55e' : themeStyles.doorStroke;

                  return (
                    <g
                      key={d.door_id || `door_${dIdx}`}
                      className="cursor-move select-none"
                      onMouseDown={(e) => {
                        if (viewMode !== 'plan') return;
                        e.stopPropagation();
                        onSelectRoom?.(null);
                        onSelectWindow?.(null);
                        onSelectDoor?.(d.door_id);
                        if (onCommitDoorMove) {
                          const startM = clientToMetric(e.clientX, e.clientY);
                          if (startM) {
                            setCadDrag({
                              mode: 'move-door',
                              id: d.door_id,
                              floorId: d.floor_id || activeFloor.floor_id,
                              startMetric: startM,
                              livePos: d.position,
                              liveWallAxis: (d as any).wall_axis === 'vertical' ? 'vertical' : 'horizontal',
                              widthM: r,
                              moved: false,
                            });
                          }
                        }
                      }}
                      onClick={(e) => e.stopPropagation()}
                    >
                      {/* Invisible wider hit-target for effortless grabbing */}
                      <circle cx={dx} cy={dy} r={Math.max(0.75, r * 0.8)} fill="transparent" />
                      {isDoorSelected && (
                        <circle
                          cx={dx}
                          cy={dy}
                          r={Math.max(0.55, r * 0.65)}
                          fill="rgba(244, 63, 94, 0.14)"
                          stroke="#f43f5e"
                          strokeWidth="0.06"
                          strokeDasharray="0.14, 0.08"
                        />
                      )}

                      {isVert ? (
                        <>
                          {/* Vertical Wall Cutout & Jambs */}
                          <rect x={dx - 0.14} y={dy - r / 2} width="0.28" height={r} fill={theme === 'paper' ? '#fcfbf9' : '#091b2e'} />
                          <rect x={dx - 0.12} y={dy - r / 2 - 0.05} width="0.24" height="0.08" fill={themeStyles.wallStroke} />
                          <rect x={dx - 0.12} y={dy + r / 2 - 0.03} width="0.24" height="0.08" fill={themeStyles.wallStroke} />
                          <circle cx={dx} cy={dy - r / 2} r="0.06" fill={strokeCol} />
                          {/* Leaf opening East or West */}
                          <line
                            x1={dx}
                            y1={dy - r / 2}
                            x2={flipSwing ? dx - r : dx + r}
                            y2={dy - r / 2}
                            stroke={strokeCol}
                            strokeWidth="0.12"
                            strokeLinecap="square"
                          />
                          {/* 90° Swing Arc */}
                          <path
                            d={
                              flipSwing
                                ? `M ${dx} ${dy + r / 2} A ${r} ${r} 0 0 1 ${dx - r} ${dy - r / 2}`
                                : `M ${dx} ${dy + r / 2} A ${r} ${r} 0 0 0 ${dx + r} ${dy - r / 2}`
                            }
                            fill="none"
                            stroke={strokeCol}
                            strokeWidth="0.05"
                            strokeDasharray="0.12, 0.06"
                          />
                        </>
                      ) : (
                        <>
                          {/* Horizontal Wall Cutout & Jambs */}
                          <rect x={dx - r / 2} y={dy - 0.14} width={r} height="0.28" fill={theme === 'paper' ? '#fcfbf9' : '#091b2e'} />
                          <rect x={dx - r / 2 - 0.05} y={dy - 0.12} width="0.08" height="0.24" fill={themeStyles.wallStroke} />
                          <rect x={dx + r / 2 - 0.03} y={dy - 0.12} width="0.08" height="0.24" fill={themeStyles.wallStroke} />
                          <circle cx={dx - r / 2} cy={dy} r="0.06" fill={strokeCol} />
                          {/* Leaf opening North or South */}
                          <line
                            x1={dx - r / 2}
                            y1={dy}
                            x2={dx - r / 2}
                            y2={flipSwing ? dy + r : dy - r}
                            stroke={strokeCol}
                            strokeWidth="0.12"
                            strokeLinecap="square"
                          />
                          {/* 90° Swing Arc */}
                          <path
                            d={
                              flipSwing
                                ? `M ${dx + r / 2} ${dy} A ${r} ${r} 0 0 1 ${dx - r / 2} ${dy + r}`
                                : `M ${dx + r / 2} ${dy} A ${r} ${r} 0 0 0 ${dx - r / 2} ${dy - r}`
                            }
                            fill="none"
                            stroke={strokeCol}
                            strokeWidth="0.05"
                            strokeDasharray="0.12, 0.06"
                          />
                        </>
                      )}

                      {/* Architectural CAD Door Tag Badge */}
                      {showLabels && (
                        <g className="pointer-events-none">
                          <rect
                            x={dx - 0.48}
                            y={dy - 0.22}
                            width="0.96"
                            height="0.4"
                            rx="0.2"
                            fill={theme === 'paper' ? '#ffffff' : '#0f172a'}
                            stroke={strokeCol}
                            strokeWidth={isDoorSelected ? '0.07' : '0.035'}
                          />
                          <text
                            x={dx}
                            y={dy + 0.05}
                            fontSize="0.2"
                            fill={strokeCol}
                            textAnchor="middle"
                            className="font-mono font-bold"
                          >
                            {String(d.door_id || '').includes('REAR') || d.connected_space_ids?.includes('EXTERIOR_REAR')
                              ? `REAR DOOR (${r.toFixed(2)}m)`
                              : isMain
                              ? `MAIN DOOR D1 (${r.toFixed(2)}m)`
                              : `${doorCode} (${r.toFixed(2)}m)`}
                          </text>
                        </g>
                      )}
                    </g>
                  );
                })}

              {/* 1.7 Interactive Drag-and-Drop Architectural Window Symbols */}
              {activeFloor &&
                activeFloor.windows &&
                activeFloor.windows.map((w, wIdx) => {
                  const isDraggingWin = cadDrag?.mode === 'move-window' && cadDrag.id === w.window_id;
                  const wPos = isDraggingWin && cadDrag.livePos ? cadDrag.livePos : w.position;
                  const wx = wPos.x;
                  const wy = -wPos.y;
                  const wLen = (w as any).width_m ?? (w as any).width ?? 1.2;
                  const wHeight = (w as any).height_m ?? 1.2;
                  const isBig = wLen >= 1.2;
                  const isWinSelected = selectedWindowId === w.window_id || isDraggingWin;
                  const isUserWin = String(w.window_id || '').includes('_U');
                  const winStroke = isWinSelected ? '#f43f5e' : isUserWin ? '#22d3ee' : themeStyles.windowStroke;

                  const isVertical = isDraggingWin && cadDrag?.liveWallAxis
                    ? cadDrag.liveWallAxis === 'vertical'
                    : (w as any).wall_axis === 'vertical' || w.orientation === 'east' || w.orientation === 'west';

                  return (
                    <g
                      key={w.window_id || `win_${wIdx}`}
                      className="cursor-move select-none"
                      onMouseDown={(e) => {
                        if (viewMode !== 'plan') return;
                        e.stopPropagation();
                        onSelectRoom?.(null);
                        onSelectDoor?.(null);
                        onSelectWindow?.(w.window_id);
                        if (onCommitWindowMove) {
                          const startM = clientToMetric(e.clientX, e.clientY);
                          if (startM) {
                            setCadDrag({
                              mode: 'move-window',
                              id: w.window_id,
                              floorId: w.floor_id || activeFloor.floor_id,
                              startMetric: startM,
                              livePos: w.position,
                              liveWallAxis: isVertical ? 'vertical' : 'horizontal',
                              widthM: wLen,
                              heightM: wHeight,
                              moved: false,
                            });
                          }
                        }
                      }}
                      onClick={(e) => e.stopPropagation()}
                    >
                      {/* Invisible grab target */}
                      <circle cx={wx} cy={wy} r={Math.max(0.75, wLen * 0.7)} fill="transparent" />
                      {isWinSelected && (
                        <circle
                          cx={wx}
                          cy={wy}
                          r={Math.max(0.6, wLen * 0.55)}
                          fill="rgba(56, 189, 248, 0.14)"
                          stroke="#f43f5e"
                          strokeWidth="0.06"
                          strokeDasharray="0.14, 0.08"
                        />
                      )}
                      {isVertical ? (
                        <>
                          {/* Projecting Window Sill Line for Vertical Wall */}
                          <line
                            x1={w.orientation === 'east' ? wx + 0.16 : wx - 0.16}
                            y1={wy - wLen / 2 - 0.12}
                            x2={w.orientation === 'east' ? wx + 0.16 : wx - 0.16}
                            y2={wy + wLen / 2 + 0.12}
                            stroke="#38bdf8"
                            strokeWidth="0.08"
                            strokeLinecap="square"
                          />
                          {/* Wall Opening Cutout Reveal Box */}
                          <rect
                            x={wx - 0.14}
                            y={wy - wLen / 2}
                            width="0.28"
                            height={wLen}
                            fill={theme === 'paper' ? '#ffffff' : '#0f172a'}
                            stroke={themeStyles.windowStroke}
                            strokeWidth="0.08"
                          />
                          {/* Wall cut reveal returns at ends */}
                          <line x1={wx - 0.14} y1={wy - wLen / 2} x2={wx + 0.14} y2={wy - wLen / 2} stroke={themeStyles.wallStroke} strokeWidth="0.08" />
                          <line x1={wx - 0.14} y1={wy + wLen / 2} x2={wx + 0.14} y2={wy + wLen / 2} stroke={themeStyles.wallStroke} strokeWidth="0.08" />
                          {/* Double-Glazing Panes */}
                          <line x1={wx - 0.04} y1={wy - wLen / 2} x2={wx - 0.04} y2={wy + wLen / 2} stroke="#38bdf8" strokeWidth="0.04" />
                          <line x1={wx + 0.04} y1={wy - wLen / 2} x2={wx + 0.04} y2={wy + wLen / 2} stroke="#38bdf8" strokeWidth="0.04" />
                          {/* Center Mullion Divider */}
                          {isBig && (
                            <line x1={wx - 0.14} y1={wy} x2={wx + 0.14} y2={wy} stroke="#38bdf8" strokeWidth="0.05" />
                          )}
                        </>
                      ) : (
                        <>
                          {/* Projecting Window Sill Line for Horizontal Wall */}
                          <line
                            x1={wx - wLen / 2 - 0.12}
                            y1={w.orientation === 'north' ? wy - 0.16 : wy + 0.16}
                            x2={wx + wLen / 2 + 0.12}
                            y2={w.orientation === 'north' ? wy - 0.16 : wy + 0.16}
                            stroke="#38bdf8"
                            strokeWidth="0.08"
                            strokeLinecap="square"
                          />
                          {/* Wall Opening Cutout Reveal Box */}
                          <rect
                            x={wx - wLen / 2}
                            y={wy - 0.14}
                            width={wLen}
                            height="0.28"
                            fill={theme === 'paper' ? '#ffffff' : '#0f172a'}
                            stroke={themeStyles.windowStroke}
                            strokeWidth="0.08"
                          />
                          {/* Wall cut reveal returns at ends */}
                          <line x1={wx - wLen / 2} y1={wy - 0.14} x2={wx - wLen / 2} y2={wy + 0.14} stroke={themeStyles.wallStroke} strokeWidth="0.08" />
                          <line x1={wx + wLen / 2} y1={wy - 0.14} x2={wx + wLen / 2} y2={wy + 0.14} stroke={themeStyles.wallStroke} strokeWidth="0.08" />
                          {/* Double-Glazing Panes */}
                          <line x1={wx - wLen / 2} y1={wy - 0.04} x2={wx + wLen / 2} y2={wy - 0.04} stroke="#38bdf8" strokeWidth="0.04" />
                          <line x1={wx - wLen / 2} y1={wy + 0.04} x2={wx + wLen / 2} y2={wy + 0.04} stroke="#38bdf8" strokeWidth="0.04" />
                          {/* Center Mullion Divider */}
                          {isBig && (
                            <line x1={wx} y1={wy - 0.14} x2={wx} y2={wy + 0.14} stroke="#38bdf8" strokeWidth="0.05" />
                          )}
                        </>
                      )}

                      {/* Architectural CAD Window Tag Badge */}
                      {showLabels && (
                        <g>
                          <rect
                            x={wx - 0.55}
                            y={wy - 0.52}
                            width="1.1"
                            height="0.38"
                            rx="0.19"
                            fill={theme === 'paper' ? '#ffffff' : '#0f172a'}
                            stroke={winStroke}
                            strokeWidth={isWinSelected ? '0.07' : '0.035'}
                          />
                          <text
                            x={wx}
                            y={wy - 0.26}
                            fontSize="0.2"
                            fill={winStroke}
                            textAnchor="middle"
                            className="font-mono font-bold"
                          >
                            W{wIdx + 1} ({wLen.toFixed(1)}m)
                          </text>
                        </g>
                      )}
                    </g>
                  );
                })}

              {/* 1.75 Live Drag-and-Drop Ghost Preview on Canvas */}
              {isDropHover && dropPreview && activePaletteDrag && (
                <g className="pointer-events-none">
                  {activePaletteDrag.kind === 'room' ? (
                    (() => {
                      const gw = activePaletteDrag.defaultW || 3.4;
                      const gl = activePaletteDrag.defaultL || 3.4;
                      return (
                        <g>
                          <rect
                            x={dropPreview.pos.x - gw / 2}
                            y={-dropPreview.pos.y - gl / 2}
                            width={gw}
                            height={gl}
                            fill="rgba(34, 211, 238, 0.28)"
                            stroke="#22d3ee"
                            strokeWidth="0.16"
                            strokeDasharray="0.25, 0.15"
                          />
                          <text
                            x={dropPreview.pos.x}
                            y={-dropPreview.pos.y}
                            fontSize="0.32"
                            fill="#ffffff"
                            textAnchor="middle"
                            className="font-mono font-bold"
                          >
                            + {activePaletteDrag.label} ({gw}m × {gl}m)
                          </text>
                        </g>
                      );
                    })()
                  ) : activePaletteDrag.kind === 'door' ? (
                    <g>
                      <circle
                        cx={dropPreview.pos.x}
                        cy={-dropPreview.pos.y}
                        r="0.6"
                        fill="rgba(16, 185, 129, 0.3)"
                        stroke="#10b981"
                        strokeWidth="0.12"
                        strokeDasharray="0.18, 0.1"
                      />
                      <text
                        x={dropPreview.pos.x}
                        y={-dropPreview.pos.y - 0.75}
                        fontSize="0.26"
                        fill="#34d399"
                        textAnchor="middle"
                        className="font-mono font-bold"
                      >
                        SNAP DOOR HERE
                      </text>
                    </g>
                  ) : (
                    <g>
                      <circle
                        cx={dropPreview.pos.x}
                        cy={-dropPreview.pos.y}
                        r="0.65"
                        fill="rgba(56, 189, 248, 0.3)"
                        stroke="#38bdf8"
                        strokeWidth="0.12"
                        strokeDasharray="0.18, 0.1"
                      />
                      <text
                        x={dropPreview.pos.x}
                        y={-dropPreview.pos.y - 0.8}
                        fontSize="0.26"
                        fill="#38bdf8"
                        textAnchor="middle"
                        className="font-mono font-bold"
                      >
                        SNAP EXTERIOR WINDOW
                      </text>
                    </g>
                  )}
                </g>
              )}

              {/* 1.8 Architectural Dimension Chains (Land Perimeter + Building Overall Footprint) */}
              {showDimensions && landPoly.length > 2 && (
                <g id="dimension-chains" className="pointer-events-none">
                  {landPoly.map((p, idx) => {
                    const nextP = landPoly[(idx + 1) % landPoly.length];
                    const midX = (p.x + nextP.x) / 2;
                    const midY = (p.y + nextP.y) / 2;
                    const dist = Math.hypot(nextP.x - p.x, nextP.y - p.y);

                    return (
                      <g key={`dim_chain_${idx}`}>
                        <text
                          x={midX}
                          y={-midY - 0.25}
                          fontSize="0.32"
                          fill={themeStyles.dimText}
                          textAnchor="middle"
                          className="font-mono font-bold"
                        >
                          {dist.toFixed(2)}m ({(dist * 3.28084).toFixed(1)}ft)
                        </text>
                      </g>
                    );
                  })}

                  {/* Building Overall Width & Depth Dimension Strings (AutoCAD Architectural Style) */}
                  {activeFloor && activeFloor.rooms.length > 0 && (() => {
                    const bPts = activeFloor.rooms.flatMap((r) => r.polygon);
                    if (bPts.length === 0) return null;
                    const bMinX = Math.min(...bPts.map((p) => p.x));
                    const bMaxX = Math.max(...bPts.map((p) => p.x));
                    const bMinY = Math.min(...bPts.map((p) => p.y));
                    const bMaxY = Math.max(...bPts.map((p) => p.y));
                    const bW = bMaxX - bMinX;
                    const bL = bMaxY - bMinY;
                    const off = 0.85;
                    return (
                      <g id="building-overall-dims">
                        {/* Bottom Width Dimension */}
                        <line x1={bMinX} y1={-bMinY + off} x2={bMaxX} y2={-bMinY + off} stroke="#f59e0b" strokeWidth="0.07" />
                        <line x1={bMinX} y1={-bMinY + off - 0.2} x2={bMinX} y2={-bMinY + off + 0.2} stroke="#f59e0b" strokeWidth="0.09" />
                        <line x1={bMaxX} y1={-bMinY + off - 0.2} x2={bMaxX} y2={-bMinY + off + 0.2} stroke="#f59e0b" strokeWidth="0.09" />
                        <text
                          x={(bMinX + bMaxX) / 2}
                          y={-bMinY + off + 0.42}
                          fontSize="0.3"
                          fill="#fbbf24"
                          textAnchor="middle"
                          className="font-mono font-bold"
                        >
                          BLDG WIDTH: {bW.toFixed(2)}m ({(bW * 3.28084).toFixed(1)}ft)
                        </text>

                        {/* Right Depth Dimension */}
                        <line x1={bMaxX + off} y1={-bMinY} x2={bMaxX + off} y2={-bMaxY} stroke="#f59e0b" strokeWidth="0.07" />
                        <line x1={bMaxX + off - 0.2} y1={-bMinY} x2={bMaxX + off + 0.2} y2={-bMinY} stroke="#f59e0b" strokeWidth="0.09" />
                        <line x1={bMaxX + off - 0.2} y1={-bMaxY} x2={bMaxX + off + 0.2} y2={-bMaxY} stroke="#f59e0b" strokeWidth="0.09" />
                        <text
                          x={bMaxX + off + 0.45}
                          y={-(bMinY + bMaxY) / 2}
                          fontSize="0.3"
                          fill="#fbbf24"
                          textAnchor="middle"
                          className="font-mono font-bold"
                          transform={`rotate(-90 ${bMaxX + off + 0.45} ${-(bMinY + bMaxY) / 2})`}
                        >
                          BLDG DEPTH: {bL.toFixed(2)}m ({(bL * 3.28084).toFixed(1)}ft)
                        </text>
                      </g>
                    );
                  })()}
                </g>
              )}

              {/* 1.9 Graphic Scale Bar */}
              <g transform={`translate(${minX}, ${-(minY - 1.5)})`}>
                <line x1="0" y1="0" x2="5" y2="0" stroke={themeStyles.dimLine} strokeWidth="0.12" />
                <line x1="0" y1="-0.2" x2="0" y2="0.2" stroke={themeStyles.dimLine} strokeWidth="0.12" />
                <line x1="2.5" y1="-0.15" x2="2.5" y2="0.15" stroke={themeStyles.dimLine} strokeWidth="0.08" />
                <line x1="5" y1="-0.2" x2="5" y2="0.2" stroke={themeStyles.dimLine} strokeWidth="0.12" />
                <text x="0" y="0.5" fontSize="0.24" fill={themeStyles.dimText} textAnchor="middle" className="font-mono">0m</text>
                <text x="2.5" y="0.5" fontSize="0.24" fill={themeStyles.dimText} textAnchor="middle" className="font-mono">2.5m</text>
                <text x="5" y="0.5" fontSize="0.24" fill={themeStyles.dimText} textAnchor="middle" className="font-mono">5.0m</text>
              </g>
            </g>
          )}

          {/* ============================================================= */}
          {/* 2. FRONT ELEVATION VIEW (ඉදිරි පෙනුම - Front Facade)          */}
          {/* ============================================================= */}
          {viewMode === 'front' && (
            <g id="front-elevation">
              {/* Earth Hatch Ground Foundation */}
              <rect
                x={minX - 4}
                y="0"
                width={width + 8}
                height="1.5"
                fill="url(#earth-hatch)"
                stroke="#334155"
                strokeWidth="0.1"
              />
              <line x1={minX - 4} y1="0" x2={maxX + 4} y2="0" stroke="#475569" strokeWidth="0.3" />
              <text x={minX - 3.8} y="0.45" fontSize="0.28" fill="#64748b" className="font-mono font-bold">
                GL ±0.00m (NATURAL GROUND LEVEL)
              </text>

              {/* Plinth Level */}
              <line x1={minX - 2} y1={-plinthHeight} x2={maxX + 2} y2={-plinthHeight} stroke="#94a3b8" strokeWidth="0.15" />
              <text x={maxX + 0.8} y={-plinthHeight + 0.08} fontSize="0.24" fill="#94a3b8" className="font-mono">
                PL +0.45m (PLINTH)
              </text>

              {/* Multi-Storey Exterior Facade Volumes */}
              {floors.map((fl, fIdx) => {
                const baseZ = plinthHeight + fIdx * floorHeight;
                const topZ = baseZ + floorHeight;

                return (
                  <g key={`front_fl_${fl.floor_id}`}>
                    {/* Floor Level Datum Line & Indicator */}
                    <line x1={minX - 3} y1={-baseZ} x2={maxX + 3} y2={-baseZ} stroke={themeStyles.dimLine} strokeWidth="0.1" strokeDasharray="0.6, 0.3" />
                    <circle cx={minX - 3} cy={-baseZ} r="0.2" fill="none" stroke="#38bdf8" strokeWidth="0.06" />
                    <text x={maxX + 0.8} y={-baseZ + 0.1} fontSize="0.26" fill="#38bdf8" className="font-mono font-bold">
                      ⌖ {fl.name} F.F.L. (+{baseZ.toFixed(2)}m)
                    </text>

                    {/* Realistic Architectural Front Facade Wall */}
                    <rect
                      x={minX}
                      y={-topZ}
                      width={maxX - minX}
                      height={floorHeight}
                      fill={theme === 'paper' ? '#f8fafc' : 'rgba(30, 41, 59, 0.65)'}
                      stroke={themeStyles.wallStroke}
                      strokeWidth="0.18"
                    />
                    {/* Floor Band & Lintel Band */}
                    <line x1={minX} y1={-topZ} x2={maxX} y2={-topZ} stroke={themeStyles.innerWallStroke} strokeWidth="0.1" />
                    <line x1={minX} y1={-(baseZ + 2.1)} x2={maxX} y2={-(baseZ + 2.1)} stroke={themeStyles.dimLine} strokeWidth="0.06" strokeDasharray="0.4, 0.4" opacity="0.5" />

                    {/* Front Elevation Windows with Framing & Glazing */}
                    {fl.windows &&
                      fl.windows
                        .filter((w) => w.orientation === 'south' || ((w as any).wall_axis === 'horizontal' && w.position.y <= (minY + maxY) / 2))
                        .map((w) => {
                          const winW = (w as any).width_m ?? (w as any).width ?? 1.4;
                          const winH = (w as any).height_m ?? 1.2;
                          const sillH = (w as any).sill_height_m ?? 0.9;
                          const winBottomZ = baseZ + sillH;

                          return (
                            <g key={`front_win_elev_${w.window_id}`}>
                              {/* Window Lintel Header */}
                              <rect
                                x={w.position.x - winW / 2 - 0.08}
                                y={-(winBottomZ + winH + 0.12)}
                                width={winW + 0.16}
                                height="0.12"
                                fill={theme === 'paper' ? '#cbd5e1' : '#334155'}
                                stroke={themeStyles.wallStroke}
                                strokeWidth="0.06"
                              />
                              {/* Window Outer Casing */}
                              <rect
                                x={w.position.x - winW / 2}
                                y={-(winBottomZ + winH)}
                                width={winW}
                                height={winH}
                                fill="rgba(56, 189, 248, 0.18)"
                                stroke="#0284c7"
                                strokeWidth="0.12"
                              />
                              {/* Projecting Window Sill */}
                              <rect
                                x={w.position.x - winW / 2 - 0.15}
                                y={-winBottomZ}
                                width={winW + 0.3}
                                height="0.1"
                                fill={theme === 'paper' ? '#94a3b8' : '#475569'}
                                stroke="#0284c7"
                                strokeWidth="0.08"
                              />
                              {/* Mullion & Transom Divider */}
                              <line
                                x1={w.position.x}
                                y1={-(winBottomZ + winH)}
                                x2={w.position.x}
                                y2={-winBottomZ}
                                stroke="#38bdf8"
                                strokeWidth="0.06"
                              />
                              {/* Glass reflection highlight */}
                              <line
                                x1={w.position.x - winW / 2 + 0.15}
                                y1={-(winBottomZ + winH - 0.15)}
                                x2={w.position.x - 0.1}
                                y2={-(winBottomZ + 0.25)}
                                stroke="rgba(255,255,255,0.4)"
                                strokeWidth="0.05"
                              />
                            </g>
                          );
                        })}

                    {/* Front Entrance Door on Ground Level */}
                    {fIdx === 0 &&
                      fl.doors &&
                      fl.doors
                        .filter((d) => d.is_external_entrance)
                        .map((d) => {
                          const doorW = (d as any).width_m ?? (d as any).width ?? 1.1;
                          const doorH = 2.1;
                          const doorBottomZ = plinthHeight;

                          return (
                            <g key={`front_door_elev_${d.door_id}`}>
                              {/* Door Frame */}
                              <rect
                                x={d.position.x - doorW / 2}
                                y={-(doorBottomZ + doorH)}
                                width={doorW}
                                height={doorH}
                                fill="rgba(34, 197, 94, 0.2)"
                                stroke="#16a34a"
                                strokeWidth="0.14"
                              />
                              {/* Door Panels */}
                              <rect
                                x={d.position.x - doorW / 2 + 0.1}
                                y={-(doorBottomZ + doorH - 0.1)}
                                width={doorW - 0.2}
                                height={doorH / 2 - 0.15}
                                fill="none"
                                stroke="#22c55e"
                                strokeWidth="0.06"
                              />
                              <rect
                                x={d.position.x - doorW / 2 + 0.1}
                                y={-(doorBottomZ + doorH / 2 - 0.05)}
                                width={doorW - 0.2}
                                height={doorH / 2 - 0.15}
                                fill="none"
                                stroke="#22c55e"
                                strokeWidth="0.06"
                              />
                              {/* Door Handle */}
                              <circle cx={d.position.x + doorW / 2 - 0.18} cy={-(doorBottomZ + 1.0)} r="0.06" fill="#facc15" />
                              <text
                                x={d.position.x}
                                y={-(doorBottomZ + doorH + 0.2)}
                                fontSize="0.24"
                                fill="#22c55e"
                                textAnchor="middle"
                                className="font-bold"
                              >
                                MAIN ENTRANCE
                              </text>
                            </g>
                          );
                        })}
                  </g>
                );
              })}

              {/* Roof Facade Profiles (Gable, Hip, Flat Terrace) */}
              {(() => {
                const midX = (minX + maxX) / 2;
                const overhang = 0.6;

                if (roofType === 'gable') {
                  return (
                    <g id="roof-gable">
                      <polygon
                        points={`${minX - overhang},-${topWallZ} ${midX},-${topWallZ + roofHeight} ${maxX + overhang},-${topWallZ}`}
                        fill="rgba(234, 88, 12, 0.35)"
                        stroke="#ea580c"
                        strokeWidth="0.22"
                      />
                      {/* Ridge line */}
                      <line x1={midX} y1={-(topWallZ + roofHeight)} x2={midX} y2={-topWallZ} stroke="#f97316" strokeWidth="0.08" strokeDasharray="0.3, 0.15" />
                      {/* Ridge datum */}
                      <text x={midX} y={-(topWallZ + roofHeight + 0.3)} fontSize="0.28" fill="#fdba74" textAnchor="middle" className="font-mono font-bold">
                        ▲ RIDGE LEVEL (+{(topWallZ + roofHeight).toFixed(2)}m)
                      </text>
                    </g>
                  );
                }

                if (roofType === 'hip') {
                  const hipInset = (maxX - minX) * 0.2;
                  return (
                    <g id="roof-hip">
                      <polygon
                        points={`${minX - overhang},-${topWallZ} ${minX + hipInset},-${topWallZ + roofHeight} ${maxX - hipInset},-${topWallZ + roofHeight} ${maxX + overhang},-${topWallZ}`}
                        fill="rgba(234, 88, 12, 0.35)"
                        stroke="#ea580c"
                        strokeWidth="0.22"
                      />
                      <line x1={minX + hipInset} y1={-(topWallZ + roofHeight)} x2={maxX - hipInset} y2={-(topWallZ + roofHeight)} stroke="#fdba74" strokeWidth="0.12" />
                    </g>
                  );
                }

                // Flat slab / Accessible rooftop parapet
                return (
                  <g id="roof-flat">
                    <rect
                      x={minX - 0.2}
                      y={-(topWallZ + 1.0)}
                      width={width + 0.4}
                      height="1.0"
                      fill="rgba(100, 116, 139, 0.3)"
                      stroke="#64748b"
                      strokeWidth="0.16"
                    />
                    <text x={midX} y={-(topWallZ + 0.4)} fontSize="0.28" fill="#94a3b8" textAnchor="middle" className="font-mono font-bold">
                      PARAPET LEVEL (+{(topWallZ + 1.0).toFixed(2)}m)
                    </text>
                  </g>
                );
              })()}

              {/* Total Height Dimension String on Left Side */}
              <g id="elevation-height-dimension">
                <line x1={minX - 2.5} y1="0" x2={minX - 2.5} y2={-totalBuildingHeight} stroke={themeStyles.dimLine} strokeWidth="0.1" />
                <line x1={minX - 2.8} y1="0" x2={minX - 2.2} y2="0" stroke={themeStyles.dimLine} strokeWidth="0.12" />
                <line x1={minX - 2.8} y1={-totalBuildingHeight} x2={minX - 2.2} y2={-totalBuildingHeight} stroke={themeStyles.dimLine} strokeWidth="0.12" />
                <text
                  x={minX - 2.7}
                  y={-totalBuildingHeight / 2}
                  fontSize="0.32"
                  fill="#38bdf8"
                  textAnchor="middle"
                  className="font-mono font-bold"
                  transform={`rotate(-90 ${minX - 2.7} ${-totalBuildingHeight / 2})`}
                >
                  TOTAL HEIGHT {totalBuildingHeight.toFixed(2)}m
                </text>
              </g>
            </g>
          )}

          {/* ============================================================= */}
          {/* 3. SIDE ELEVATION VIEW (පැති පෙනුම - Side Facade)              */}
          {/* ============================================================= */}
          {viewMode === 'side' && (
            <g id="side-elevation">
              {/* Earth Foundation Ground */}
              <rect
                x={minY - 4}
                y="0"
                width={height + 8}
                height="1.5"
                fill="url(#earth-hatch)"
                stroke="#334155"
                strokeWidth="0.1"
              />
              <line x1={minY - 4} y1="0" x2={maxY + 4} y2="0" stroke="#475569" strokeWidth="0.3" />
              <text x={minY - 3.8} y="0.45" fontSize="0.28" fill="#64748b" className="font-mono font-bold">
                GL ±0.00m (NATURAL GROUND LEVEL)
              </text>

              {/* Plinth Level */}
              <line x1={minY - 2} y1={-plinthHeight} x2={maxY + 2} y2={-plinthHeight} stroke="#94a3b8" strokeWidth="0.15" />
              <text x={maxY + 0.8} y={-plinthHeight + 0.08} fontSize="0.24" fill="#94a3b8" className="font-mono">
                PL +0.45m (PLINTH)
              </text>

              {/* Multi-Storey Side Volumes along Building Depth */}
              {floors.map((fl, fIdx) => {
                const baseZ = plinthHeight + fIdx * floorHeight;
                const topZ = baseZ + floorHeight;

                return (
                  <g key={`side_fl_${fl.floor_id}`}>
                    <line x1={minY - 3} y1={-baseZ} x2={maxY + 3} y2={-baseZ} stroke={themeStyles.dimLine} strokeWidth="0.1" strokeDasharray="0.6, 0.3" />
                    <text x={maxY + 0.8} y={-baseZ + 0.1} fontSize="0.26" fill="#38bdf8" className="font-mono font-bold">
                      ⌖ {fl.name} F.F.L. (+{baseZ.toFixed(2)}m)
                    </text>

                    {/* Realistic Architectural Side Facade Wall */}
                    <rect
                      x={minY}
                      y={-topZ}
                      width={maxY - minY}
                      height={floorHeight}
                      fill={theme === 'paper' ? '#f8fafc' : 'rgba(30, 41, 59, 0.65)'}
                      stroke={themeStyles.wallStroke}
                      strokeWidth="0.18"
                    />
                    {/* Floor Band & Lintel Band */}
                    <line x1={minY} y1={-topZ} x2={maxY} y2={-topZ} stroke={themeStyles.innerWallStroke} strokeWidth="0.1" />
                    <line x1={minY} y1={-(baseZ + 2.1)} x2={maxY} y2={-(baseZ + 2.1)} stroke={themeStyles.dimLine} strokeWidth="0.06" strokeDasharray="0.4, 0.4" opacity="0.5" />

                    {/* Side Elevation Windows with Framing & Glazing */}
                    {fl.windows &&
                      fl.windows
                        .filter((w) => w.orientation === 'east' || w.orientation === 'west' || (w as any).wall_axis === 'vertical')
                        .map((w) => {
                          const winW = (w as any).width_m ?? (w as any).width ?? 1.2;
                          const winH = (w as any).height_m ?? 1.2;
                          const sillH = (w as any).sill_height_m ?? 0.9;
                          const winBottomZ = baseZ + sillH;

                          return (
                            <g key={`side_win_elev_${w.window_id}`}>
                              {/* Window Lintel Header */}
                              <rect
                                x={w.position.y - winW / 2 - 0.08}
                                y={-(winBottomZ + winH + 0.12)}
                                width={winW + 0.16}
                                height="0.12"
                                fill={theme === 'paper' ? '#cbd5e1' : '#334155'}
                                stroke={themeStyles.wallStroke}
                                strokeWidth="0.06"
                              />
                              {/* Window Outer Casing */}
                              <rect
                                x={w.position.y - winW / 2}
                                y={-(winBottomZ + winH)}
                                width={winW}
                                height={winH}
                                fill="rgba(56, 189, 248, 0.18)"
                                stroke="#0284c7"
                                strokeWidth="0.12"
                              />
                              {/* Projecting Window Sill */}
                              <rect
                                x={w.position.y - winW / 2 - 0.15}
                                y={-winBottomZ}
                                width={winW + 0.3}
                                height="0.1"
                                fill={theme === 'paper' ? '#94a3b8' : '#475569'}
                                stroke="#0284c7"
                                strokeWidth="0.08"
                              />
                              {/* Mullion Divider */}
                              <line
                                x1={w.position.y}
                                y1={-(winBottomZ + winH)}
                                x2={w.position.y}
                                y2={-winBottomZ}
                                stroke="#38bdf8"
                                strokeWidth="0.06"
                              />
                              {/* Glass reflection highlight */}
                              <line
                                x1={w.position.y - winW / 2 + 0.15}
                                y1={-(winBottomZ + winH - 0.15)}
                                x2={w.position.y - 0.1}
                                y2={-(winBottomZ + 0.25)}
                                stroke="rgba(255,255,255,0.4)"
                                strokeWidth="0.05"
                              />
                            </g>
                          );
                        })}
                  </g>
                );
              })}

              {/* Roof Profile along Side Pitch */}
              {(() => {
                const midY = (minY + maxY) / 2;
                const overhang = 0.6;

                return (
                  <g id="side-roof-profile">
                    <polygon
                      points={`${minY - overhang},-${topWallZ} ${midY},-${topWallZ + roofHeight} ${maxY + overhang},-${topWallZ}`}
                      fill="rgba(234, 88, 12, 0.35)"
                      stroke="#ea580c"
                      strokeWidth="0.22"
                    />
                    <text x={midY} y={-(topWallZ + roofHeight + 0.3)} fontSize="0.28" fill="#fdba74" textAnchor="middle" className="font-mono font-bold">
                      ▲ SIDE ROOF SLOPE (+{(topWallZ + roofHeight).toFixed(2)}m)
                    </text>
                  </g>
                );
              })()}
            </g>
          )}
        </svg>
      </div>
      </div>

      {/* ── CAD Control Bar (Placed below the plan so the drawing is 100% visible) ── */}
      <div className="w-full bg-card/95 backdrop-blur-md px-3 py-2 border-t border-border flex flex-wrap items-center justify-between gap-2 shadow-sm z-10">
        <div className="flex flex-wrap items-center gap-1.5">
          {/* Projection Mode Switcher */}
          <div className="flex items-center gap-0.5 bg-muted/60 p-0.5 rounded-md">
            <Button
              size="sm"
              variant={viewMode === 'plan' ? 'default' : 'ghost'}
              className="h-6 px-2.5 text-[11px] font-semibold"
              onClick={() => setViewMode('plan')}
            >
              සැලැස්ම (Plan)
            </Button>
            <Button
              size="sm"
              variant={viewMode === 'front' ? 'default' : 'ghost'}
              className="h-6 px-2.5 text-[11px] font-semibold"
              onClick={() => setViewMode('front')}
            >
              ඉදිරි පෙනුම (Front)
            </Button>
            <Button
              size="sm"
              variant={viewMode === 'side' ? 'default' : 'ghost'}
              className="h-6 px-2.5 text-[11px] font-semibold"
              onClick={() => setViewMode('side')}
            >
              පැති පෙනුම (Side)
            </Button>
          </div>

          <div className="h-4 w-[1px] bg-border my-auto mx-0.5" />

          {/* CAD Canvas Theme Switcher */}
          <div className="flex items-center gap-0.5 bg-muted/40 p-0.5 rounded-md">
            <button
              onClick={() => setTheme('blueprint')}
              className={`px-1.5 py-0.5 text-[10px] rounded font-medium ${theme === 'blueprint' ? 'bg-sky-600 text-white font-bold' : 'text-muted-foreground hover:text-foreground'}`}
              title="Blueprint CAD View"
            >
              Blueprint
            </button>
            <button
              onClick={() => setTheme('dark')}
              className={`px-1.5 py-0.5 text-[10px] rounded font-medium ${theme === 'dark' ? 'bg-slate-700 text-white font-bold' : 'text-muted-foreground hover:text-foreground'}`}
              title="Dark CAD Slate"
            >
              Dark Slate
            </button>
            <button
              onClick={() => setTheme('paper')}
              className={`px-1.5 py-0.5 text-[10px] rounded font-medium ${theme === 'paper' ? 'bg-amber-100 text-slate-900 font-bold border border-amber-300' : 'text-muted-foreground hover:text-foreground'}`}
              title="Architectural Paper Sheet"
            >
              Drafting Sheet
            </button>
          </div>

          <div className="h-4 w-[1px] bg-border my-auto mx-0.5" />

          {/* Zoom & Pan Tools */}
          <Button
            size="sm"
            variant="ghost"
            className="h-6 w-6 p-0"
            onClick={() => setZoom((z) => Math.min(z + 0.25, 4))}
            title="Zoom In"
          >
            <ZoomIn className="w-3.5 h-3.5" />
          </Button>
          <Button
            size="sm"
            variant="ghost"
            className="h-6 w-6 p-0"
            onClick={() => setZoom((z) => Math.max(z - 0.25, 0.4))}
            title="Zoom Out"
          >
            <ZoomOut className="w-3.5 h-3.5" />
          </Button>
          <Button
            size="sm"
            variant="ghost"
            className="h-6 w-6 p-0"
            onClick={() => {
              setZoom(1);
              setPan({ x: 0, y: 0 });
            }}
            title="Reset View"
          >
            <RotateCcw className="w-3.5 h-3.5" />
          </Button>

          {viewMode === 'plan' && (
            <>
              <div className="h-4 w-[1px] bg-border my-auto mx-0.5" />
              <Button
                size="sm"
                variant={showLand ? 'secondary' : 'ghost'}
                className="h-6 px-1.5 text-[10px]"
                onClick={() => setShowLand(!showLand)}
              >
                Land
              </Button>
              <Button
                size="sm"
                variant={showBuildable ? 'secondary' : 'ghost'}
                className="h-6 px-1.5 text-[10px]"
                onClick={() => setShowBuildable(!showBuildable)}
              >
                Setbacks
              </Button>
              <Button
                size="sm"
                variant={showDimensions ? 'secondary' : 'ghost'}
                className="h-6 px-1.5 text-[10px]"
                onClick={() => setShowDimensions(!showDimensions)}
              >
                Dimensions
              </Button>
              <Button
                size="sm"
                variant={showLabels ? 'secondary' : 'ghost'}
                className="h-6 px-1.5 text-[10px]"
                onClick={() => setShowLabels(!showLabels)}
              >
                Room Tags
              </Button>
              <Button
                size="sm"
                variant={showGrid ? 'secondary' : 'ghost'}
                className="h-6 px-1.5 text-[10px]"
                onClick={() => setShowGrid(!showGrid)}
              >
                CAD Grid
              </Button>
            </>
          )}
        </div>

        {/* CAD North & Scale Indicator */}
        <div className="flex items-center gap-2 text-xs font-mono ml-auto">
          <div className="flex items-center justify-center w-6 h-6 rounded-full bg-primary/10 border border-primary/30">
            <Compass className="w-4 h-4 text-primary animate-pulse" />
          </div>
          <div className="flex flex-col text-right">
            <span className="font-bold text-foreground">
              {viewMode === 'plan' ? 'NORTH UP (0° Azimuth)' : viewMode === 'front' ? 'FRONT ELEVATION' : 'SIDE ELEVATION'}
            </span>
            <span className="text-[10px] text-muted-foreground">
              {viewMode === 'plan' ? `Scale 1:100 • ${activeFloor?.name || 'Floor Plan'}` : `Scale 1:100 • Orthographic`}
            </span>
          </div>
        </div>
      </div>

      {/* ── Architectural Drawing Title Block (Bottom Bar - No Plan Overlap) ───────────── */}
      <div className={`w-full ${themeStyles.titleBlockBg} border-t ${themeStyles.titleBlockBorder} px-4 py-2.5 flex flex-wrap items-center justify-between gap-3 text-xs`}>
        <div className="flex items-center gap-2">
          <span className="font-mono font-black text-primary tracking-wider uppercase text-xs">
            ARCHAI • GAB-GEN BLUEPRINT
          </span>
          <span className="text-[10px] font-mono bg-primary/20 text-primary px-1.5 py-0.5 rounded">
            REV {data.project_revision || 1}
          </span>
        </div>
        <div className="flex flex-wrap items-center gap-x-5 gap-y-1 text-[10px]">
          <div className="flex items-center gap-1.5">
            <span className="text-muted-foreground">DRAWING:</span>
            <strong className="text-foreground">
              {viewMode === 'plan' ? 'FLOOR PLAN (සැලැස්ම)' : viewMode === 'front' ? 'FRONT ELEVATION (ඉදිරි)' : 'SIDE ELEVATION (පැති)'}
            </strong>
          </div>
          <div className="flex items-center gap-1.5">
            <span className="text-muted-foreground">SCALE:</span>
            <strong className="text-foreground font-mono">1:100 @ A3</strong>
          </div>
          <div className="flex items-center gap-1.5">
            <span className="text-muted-foreground">STATUS:</span>
            <strong className="text-emerald-400">APPROVED MASTER</strong>
          </div>
          <div className="flex items-center gap-1.5">
            <span className="text-muted-foreground">DATE:</span>
            <strong className="text-foreground font-mono">2026-10-23</strong>
          </div>
        </div>
      </div>
    </div>
  );
};
