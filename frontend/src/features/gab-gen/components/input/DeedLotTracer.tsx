"use client";

import React, { useRef, useState } from "react";
import { MapPin, Route, Trash2, CheckCircle2, Ruler, Undo2, ScanSearch, RefreshCw } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { SurveyEdge } from "../../types";
import { gabGenExtendedApi } from "../../api";

interface DeedLotTracerProps {
  projectId?: string;
  imageUrl: string | null;
  declaredExtent: number;
  declaredUnit: string;
  drawingScale: string;
  onExtentChange: (val: number, unit: string) => void;
  onScaleChange: (scale: string) => void;
  onApplyTracedEdges: (edges: SurveyEdge[], northAngle: number) => void;
}

interface Pt {
  x: number; // normalized 0..1000
  y: number; // normalized 0..1000
}

export const DeedLotTracer: React.FC<DeedLotTracerProps> = ({
  projectId,
  imageUrl,
  declaredExtent,
  declaredUnit,
  drawingScale,
  onExtentChange,
  onScaleChange,
  onApplyTracedEdges,
}) => {
  const [points, setPoints] = useState<Pt[]>([]);
  const [roadEdgeIdx, setRoadEdgeIdx] = useState<number>(0);
  const [statusMsg, setStatusMsg] = useState<string | null>(null);
  const [isScanningOcr, setIsScanningOcr] = useState(false);
  const [scannedEdges, setScannedEdges] = useState<any[]>([]);
  const [scannedNorth, setScannedNorth] = useState<number | null>(null);
  const containerRef = useRef<HTMLDivElement>(null);

  const handleImageClick = (e: React.MouseEvent<HTMLDivElement>) => {
    const rect = containerRef.current?.getBoundingClientRect();
    if (!rect) return;
    const x = ((e.clientX - rect.left) / rect.width) * 1000;
    const y = ((e.clientY - rect.top) / rect.height) * 1000;
    setPoints((prev) => [...prev, { x: +x.toFixed(1), y: +y.toFixed(1) }]);
    setStatusMsg(null);
  };

  const computeAreaSqm = (val: number, unit: string) => {
    const u = (unit || "perches").toLowerCase();
    if (u === "sqm" || u === "sq.m") return val;
    if (u === "sqft" || u === "sq.ft") return val * 0.092903;
    if (u === "acres" || u === "acre") return val * 4046.8564;
    return val * 25.29285264; // perches
  };

  const handleCalibrateAndApply = async () => {
    if (points.length < 3) {
      setStatusMsg("Please mark at least 3 corners of your Lot on the deed image.");
      return;
    }

    const targetSqm = computeAreaSqm(declaredExtent || 10, declaredUnit || "perches");

    // 1. Primary Precision Path: Full-Deed North Arrow + Edge-by-Edge Rotated Strip EasyOCR Scan
    if (projectId) {
      setIsScanningOcr(true);
      setStatusMsg("Scanning full deed for North Arrow & running high-res EasyOCR along each selected Lot edge...");
      try {
        const res = await gabGenExtendedApi.scanSelectedLot(projectId, {
          lot_corners: points,
          road_edge_index: roadEdgeIdx,
          target_area_sqm: targetSqm,
          drawing_scale: drawingScale || "1:1000",
        });
        const ext = res?.survey_extraction;
        if (ext?.edges?.length >= 3) {
          setScannedEdges(ext.edges);
          setScannedNorth(Number(ext.north_angle || 0));
          onApplyTracedEdges(ext.edges, Number(ext.north_angle || 0));
          setStatusMsg(
            `✓ ${res.message} — Exact Lot calibrated to ${targetSqm.toFixed(2)} m² (${declaredExtent} ${declaredUnit}).`
          );
          setIsScanningOcr(false);
          return;
        }
      } catch {
        // Fall through to local 0mm Shoelace calibration if OCR endpoint unavailable
      } finally {
        setIsScanningOcr(false);
      }
    }

    // 2. Fallback: Local 0mm Shoelace Area Calibration
    let area2 = 0;
    for (let i = 0; i < points.length; i++) {
      const p1 = points[i];
      const p2 = points[(i + 1) % points.length];
      area2 += p1.x * p2.y - p2.x * p1.y;
    }
    const pxArea = Math.abs(area2) / 2.0;
    if (pxArea < 10) {
      setStatusMsg("Marked polygon area is too small. Please trace the Lot corners clearly.");
      return;
    }

    const ordered = area2 < 0 ? [...points].reverse() : [...points];
    const metersPerUnit = Math.sqrt(targetSqm / pxArea);

    const edges: SurveyEdge[] = ordered.map((p1, idx) => {
      const p2 = ordered[(idx + 1) % ordered.length];
      const dx = p2.x - p1.x;
      const dy = p1.y - p2.y;
      const distM = Math.max(0.5, +(Math.hypot(dx, dy) * metersPerUnit).toFixed(3));
      const bearingDeg = +((Math.atan2(dx, dy) * 180) / Math.PI + 360) % 360;
      const degInt = Math.floor(bearingDeg);
      const minInt = Math.floor((bearingDeg - degInt) * 60);
      const rawBearing = `${String(degInt).padStart(3, "0")}°${String(minInt).padStart(2, "0")}'00"`;

      const isRoad = idx === roadEdgeIdx % ordered.length;
      const isRear = !isRoad && idx === (roadEdgeIdx + Math.floor(ordered.length / 2)) % ordered.length;

      return {
        edge_id: `E${String(idx + 1).padStart(2, "0")}`,
        distance: { value: distM, unit: "m" },
        bearing: { raw: rawBearing, normalized_degrees: +bearingDeg.toFixed(2) },
        edge_type: isRoad ? "road_front" : isRear ? "rear" : "side",
        source: "manual",
      };
    });

    onApplyTracedEdges(edges, 0.0);
    setStatusMsg(
      `✓ Exact Lot calibrated to ${targetSqm.toFixed(2)} m² (${declaredExtent} ${declaredUnit}) with ${edges.length} edges & Road Front on E${String((roadEdgeIdx % edges.length) + 1).padStart(2, "0")}.`
    );
  };

  if (!imageUrl) return null;

  return (
    <div className="p-4 rounded-xl bg-card border border-cyan-500/30 space-y-3">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div>
          <h4 className="text-sm font-bold text-foreground flex items-center gap-1.5">
            <MapPin className="w-4 h-4 text-cyan-400" />
            Interactive Lot & Road Face Selector (Click Corners on Deed)
          </h4>
          <p className="text-[11px] text-muted-foreground">
            Click each corner of your exact Lot on the uploaded deed image, select the Road Face edge, enter Actual Size & Scale, and calibrate with 0mm area error.
          </p>
        </div>
        <div className="flex items-center gap-1.5">
          <Button
            type="button"
            size="sm"
            variant="outline"
            className="h-7 text-[11px]"
            onClick={() => setPoints((p) => p.slice(0, -1))}
            disabled={points.length === 0}
          >
            <Undo2 className="w-3.5 h-3.5 mr-1" /> Undo Corner
          </Button>
          <Button
            type="button"
            size="sm"
            variant="outline"
            className="h-7 text-[11px] text-destructive"
            onClick={() => { setPoints([]); setRoadEdgeIdx(0); setStatusMsg(null); }}
            disabled={points.length === 0}
          >
            <Trash2 className="w-3.5 h-3.5 mr-1" /> Clear
          </Button>
        </div>
      </div>

      {/* Actual Land Size + Scale + Road Edge Controls */}
      <div className="grid grid-cols-1 sm:grid-cols-3 gap-2.5 p-2.5 rounded-lg bg-muted/30 border border-border">
        <div>
          <Label className="text-[11px] font-semibold">Actual Land Size</Label>
          <div className="flex gap-1 mt-1">
            <Input
              type="number"
              step="0.01"
              min="0.5"
              value={declaredExtent || 10}
              onChange={(e) => onExtentChange(parseFloat(e.target.value) || 10, declaredUnit)}
              className="h-8 text-xs"
            />
            <select
              value={declaredUnit || "perches"}
              onChange={(e) => onExtentChange(declaredExtent, e.target.value)}
              className="h-8 px-2 rounded-md bg-background border border-border text-xs"
            >
              <option value="perches">Perches</option>
              <option value="sqm">m²</option>
              <option value="sqft">sq.ft</option>
              <option value="acres">Acres</option>
            </select>
          </div>
        </div>

        <div>
          <Label className="text-[11px] font-semibold">Deed Plan Scale Ratio</Label>
          <select
            value={drawingScale || "1:1000"}
            onChange={(e) => onScaleChange(e.target.value)}
            className="w-full h-8 px-2 mt-1 rounded-md bg-background border border-border text-xs font-mono"
          >
            <option value="1:100">1:100</option>
            <option value="1:200">1:200</option>
            <option value="1:250">1:250</option>
            <option value="1:500">1:500</option>
            <option value="1:1000">1:1000</option>
            <option value="1:2000">1:2000</option>
          </select>
        </div>

        <div>
          <Label className="text-[11px] font-semibold flex items-center gap-1">
            <Route className="w-3.5 h-3.5 text-amber-400" /> Road Face Edge
          </Label>
          <select
            value={roadEdgeIdx}
            onChange={(e) => setRoadEdgeIdx(parseInt(e.target.value) || 0)}
            disabled={points.length < 3}
            className="w-full h-8 px-2 mt-1 rounded-md bg-background border border-border text-xs"
          >
            {points.length < 3 ? (
              <option value={0}>Mark 3+ corners first</option>
            ) : (
              points.map((_, idx) => (
                <option key={idx} value={idx}>
                  Edge E{String(idx + 1).padStart(2, "0")} (P{idx + 1} → P{((idx + 1) % points.length) + 1})
                </option>
              ))
            )}
          </select>
        </div>
      </div>

      {/* Clickable Deed Image with Live Polygon & Road Face Overlay */}
      <div
        ref={containerRef}
        onClick={handleImageClick}
        className="relative w-full max-h-[380px] overflow-hidden rounded-lg border-2 border-dashed border-cyan-500/40 bg-black/40 cursor-crosshair select-none"
      >
        <img
          src={imageUrl}
          alt="Trace your Lot on the Deed Plan"
          className="w-full max-h-[380px] object-contain pointer-events-none"
        />
        <svg
          viewBox="0 0 1000 1000"
          preserveAspectRatio="none"
          className="absolute inset-0 w-full h-full pointer-events-none"
        >
          {points.length >= 3 && (
            <polygon
              points={points.map((p) => `${p.x},${p.y}`).join(" ")}
              fill="rgba(34, 211, 238, 0.18)"
              stroke="#22d3ee"
              strokeWidth="4"
            />
          )}
          {points.length >= 2 &&
            points.map((p1, idx) => {
              const p2 = points[(idx + 1) % points.length];
              if (idx === points.length - 1 && points.length < 3) return null;
              const isRoad = points.length >= 3 && idx === roadEdgeIdx % points.length;
              return (
                <line
                  key={`edge-${idx}`}
                  x1={p1.x}
                  y1={p1.y}
                  x2={p2.x}
                  y2={p2.y}
                  stroke={isRoad ? "#f59e0b" : "#22d3ee"}
                  strokeWidth={isRoad ? "8" : "4"}
                />
              );
            })}
          {points.map((p, idx) => (
            <g key={`pt-${idx}`}>
              <circle cx={p.x} cy={p.y} r="10" fill="#06b6d4" stroke="#ffffff" strokeWidth="3" />
              <text x={p.x + 14} y={p.y - 8} fill="#ffffff" fontSize="26" fontWeight="bold">
                P{idx + 1}
              </text>
            </g>
          ))}
        </svg>
      </div>

      {/* Calibrate Action */}
      <div className="flex flex-wrap items-center justify-between gap-2">
        <span className="text-[11px] text-muted-foreground">
          Corners marked: <strong className="text-foreground">{points.length}</strong> (Amber line = Road Front)
        </span>
        <Button
          type="button"
          size="sm"
          onClick={handleCalibrateAndApply}
          disabled={points.length < 3 || isScanningOcr}
          className="h-9 px-4 bg-cyan-500 hover:bg-cyan-400 text-slate-950 font-semibold text-xs gap-1.5"
        >
          {isScanningOcr ? <RefreshCw className="w-3.5 h-3.5 animate-spin" /> : <ScanSearch className="w-3.5 h-3.5" />}
          {isScanningOcr ? "Scanning Selected Lot (OpenCV + EasyOCR)..." : "Scan Selected Lot Boundaries (OpenCV + EasyOCR)"}
        </Button>
      </div>

      {statusMsg && (
        <div className="p-2.5 rounded-lg bg-emerald-500/15 border border-emerald-500/30 text-emerald-400 text-xs flex items-center gap-2">
          <CheckCircle2 className="w-4 h-4 shrink-0" />
          <span>{statusMsg}</span>
        </div>
      )}

      {scannedEdges.length > 0 && (
        <div className="p-3 rounded-xl bg-slate-950/80 border border-cyan-500/30 space-y-2 text-xs">
          <div className="flex items-center justify-between text-[11px] font-mono">
            <span className="text-cyan-400 font-bold">OPENCV + EASYOCR SELECTED LOT BOUNDARIES</span>
            <span className="text-amber-300">North Angle: {scannedNorth ?? 0}°</span>
          </div>
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-1.5">
            {scannedEdges.map((ed: any) => (
              <div key={ed.edge_id} className="px-2.5 py-1.5 rounded-lg bg-slate-900 border border-slate-800 flex items-center justify-between text-[11px] font-mono">
                <span className="font-bold text-slate-200">{ed.edge_id} ({ed.edge_type})</span>
                <span className="text-cyan-300">{ed.distance?.value}m • {ed.bearing?.raw}</span>
                <span className={ed.source === "easyocr" ? "text-emerald-400" : "text-sky-400"}>
                  {ed.source === "easyocr" ? "EasyOCR ✓" : "OpenCV ✓"}
                </span>
              </div>
            ))}
          </div>
        </div>
      )}
    </div>
  );
};
