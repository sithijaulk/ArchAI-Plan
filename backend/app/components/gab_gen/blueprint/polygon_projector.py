"""
Constrained Neural Polygon Projection Pipeline for GABGEN-SiteFormer.

Converts SiteFormer predicted metric polygons (`_siteformer_polygon`) directly into
valid, non-overlapping, buildable-envelope-contained room polygons while recording
measurable geometric correction telemetry (original vs. projected polygon, area
deviation, Hausdorff boundary deviation, and correction reason).

Never silently replaces neural polygons with fixed rectangular templates.
"""
from __future__ import annotations

from typing import Any, Dict, List, Optional, Tuple
from shapely.geometry import Polygon, MultiPolygon


def _largest_polygon(geom: Any) -> Optional[Polygon]:
    if geom is None or geom.is_empty:
        return None
    if isinstance(geom, Polygon):
        return geom
    if isinstance(geom, MultiPolygon):
        geoms = [g for g in geom.geoms if isinstance(g, Polygon) and not g.is_empty]
        return max(geoms, key=lambda g: g.area) if geoms else None
    return None


def project_siteformer_polygons(
    envelope_poly: Polygon,
    rooms: List[Dict[str, Any]],
    excluded_poly: Optional[Polygon] = None,
    min_valid_area_sqm: float = 0.5,
) -> Tuple[List[Tuple[Dict[str, Any], Polygon]], List[Dict[str, Any]]]:
    """
    Projects SiteFormer predicted metric room polygons into `envelope_poly`
    while eliminating pairwise overlap and avoiding `excluded_poly` (e.g., stair core).

    Returns:
      - placed_pairs: List[(room_dict, projected_polygon)]
      - projection_audit: Per-room measurable geometric deviation records
    """
    available = envelope_poly.buffer(0)
    if excluded_poly is not None and not excluded_poly.is_empty:
        available = available.difference(excluded_poly)

    placed_pairs: List[Tuple[Dict[str, Any], Polygon]] = []
    projection_audit: List[Dict[str, Any]] = []

    for idx, r in enumerate(rooms):
        raw_pts = r.get("_siteformer_polygon")
        reasons: List[str] = []
        if not raw_pts or len(raw_pts) < 3:
            projection_audit.append({
                "room_index": idx,
                "room_name": r.get("name", f"Room {idx}"),
                "valid": False,
                "correction_reason": "missing_neural_polygon",
                "area_deviation_sqm": None,
                "boundary_deviation_m": None,
            })
            continue

        orig_poly = Polygon([(float(p[0]), float(p[1])) for p in raw_pts])
        if not orig_poly.is_valid:
            orig_poly = _largest_polygon(orig_poly.buffer(0)) or orig_poly
            reasons.append("topology_repaired")

        orig_area = float(orig_poly.area)
        projected = _largest_polygon(orig_poly.intersection(available))
        if projected is not None and not projected.equals(orig_poly):
            reasons.append("clipped_to_envelope_or_non_overlap")

        if projected is None or projected.area < min_valid_area_sqm:
            projection_audit.append({
                "room_index": idx,
                "room_name": r.get("name", f"Room {idx}"),
                "valid": False,
                "correction_reason": "degenerate_after_projection",
                "original_area_sqm": round(orig_area, 3),
                "projected_area_sqm": round(float(projected.area), 3) if projected else 0.0,
                "area_deviation_sqm": round(abs(orig_area - (float(projected.area) if projected else 0.0)), 3),
                "boundary_deviation_m": None,
            })
            continue

        proj_area = float(projected.area)
        b_dev = float(orig_poly.hausdorff_distance(projected))
        available = available.difference(projected)

        placed_pairs.append((r, projected))
        projection_audit.append({
            "room_index": idx,
            "room_name": r.get("name", f"Room {idx}"),
            "valid": True,
            "correction_reason": ",".join(reasons) if reasons else "none",
            "original_area_sqm": round(orig_area, 3),
            "projected_area_sqm": round(proj_area, 3),
            "area_deviation_sqm": round(abs(orig_area - proj_area), 3),
            "boundary_deviation_m": round(b_dev, 4),
        })

    return placed_pairs, projection_audit
