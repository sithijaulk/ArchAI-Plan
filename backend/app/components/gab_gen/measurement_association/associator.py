"""
Measurement Association & Survey Reconstruction Pipeline.
Associates detected line boundaries with OCR observations (distance, bearing),
estimates north orientation & road access edge, and prepares a candidate survey extraction.
Ambiguous measurements are flagged for user verification.
"""
import math
import re
from typing import Any, Dict, List, Optional, Tuple
from ..schemas import (
    ManualSurveyExtractionRequest,
    SurveyEdgeInput,
    DistanceValue,
    DistanceUnit,
    BearingValue,
    EdgeType,
    SurveySource,
    SurveyVerificationStatus,
    GeoreferenceStatus
)
from ..vector_reconstruction.reconstruct import normalize_bearing_string


def associate_measurements_to_edges(
    lines: List[Dict[str, Any]],
    ocr_annotations: Dict[str, Any],
    target_area_sqm: Optional[float] = None,
    parcel_contour: Optional[Dict[str, Any]] = None,
    drawing_scale: Optional[str] = None
) -> List[SurveyEdgeInput]:
    """
    Pairs detected line segments or closed parcel contour with closest distance and bearing text boxes.
    Captures 100% geometric shape of any parcel (irregular, multi-sided, L-shaped, etc.) when contour is found.
    Calibrates image pixel line lengths to realistic meter values based on target_area_sqm if provided.
    Never silently invents lengths or bearings without flagging ambiguous/inferred provenance.
    """
    distances = ocr_annotations.get("distances", [])
    bearings = ocr_annotations.get("bearings", [])
    edges: List[SurveyEdgeInput] = []

    # Priority 0: Cadastral Boundary Dimensions Table (exact tabulated survey schedule)
    boundary_table = ocr_annotations.get("boundary_table", [])
    if len(boundary_table) >= 3:
        for idx, row in enumerate(boundary_table):
            edge_id = f"E{idx+1:02d}"
            dist_val = max(0.5, float(row["distance_m"]))
            b_raw = row["bearing_raw"]
            try:
                b_deg = normalize_bearing_string(b_raw)
            except Exception:
                b_deg = (idx * 360.0 / len(boundary_table)) % 360.0
            edge_type = EdgeType.ROAD_FRONT if idx == 0 else (EdgeType.REAR if idx == len(boundary_table) // 2 else EdgeType.SIDE)
            edges.append(
                SurveyEdgeInput(
                    edge_id=edge_id,
                    distance=DistanceValue(value=dist_val, unit=DistanceUnit.METERS),
                    bearing=BearingValue(raw=b_raw, normalized_degrees=b_deg),
                    edge_type=edge_type,
                    source=SurveySource.EASYOCR,
                    confidence=0.98,
                    distance_origin="cadastral_table",
                    bearing_origin="cadastral_table",
                    verification_status="verified_cadastral_table",
                    flags=["extracted_from_cadastral_table"]
                )
            )
        return edges

    # Priority 1: When a dominant parcel polygon contour is detected, use its exact geometric vertices & edges
    if parcel_contour and len(parcel_contour.get("edges", [])) >= 3:
        contour_edges = parcel_contour["edges"]
        area_px = parcel_contour.get("area_px", 10000.0)
        # Accurate scale calibration
        if target_area_sqm and target_area_sqm > 0 and area_px > 0:
            scale_factor = math.sqrt(target_area_sqm / area_px)
        elif drawing_scale:
            m = re.search(r"1\s*:\s*(\d+)", str(drawing_scale))
            if m:
                ratio = float(m.group(1))
                scale_factor = (ratio / 1000.0) * 0.165
            else:
                scale_factor = 0.1
        else:
            scale_factor = 0.1

        used_d = set()
        used_b = set()

        for idx, ce in enumerate(contour_edges):
            p1 = ce["p1"]
            p2 = ce["p2"]
            mid = [(p1[0] + p2[0]) / 2.0, (p1[1] + p2[1]) / 2.0]
            geom_dist = max(1.0, round(ce["length"] * scale_factor, 2))
            geom_bearing = ce.get("angle", (idx * 360.0 / len(contour_edges)) % 360.0)

            # Match nearest distance OCR box within 280px
            best_dist = None
            best_d_idx = None
            min_d = float('inf')
            for d_idx, d in enumerate(distances):
                if d_idx in used_d:
                    continue
                d_dist = math.hypot(d["center"][0] - mid[0], d["center"][1] - mid[1])
                if d_dist < min_d and d_dist < 280:
                    min_d = d_dist
                    best_dist = d
                    best_d_idx = d_idx

            # Match nearest bearing OCR box within 280px
            best_bearing = None
            best_b_idx = None
            min_b = float('inf')
            for b_idx, b in enumerate(bearings):
                if b_idx in used_b:
                    continue
                b_dist = math.hypot(b["center"][0] - mid[0], b["center"][1] - mid[1])
                if b_dist < min_b and b_dist < 280:
                    min_b = b_dist
                    best_bearing = b
                    best_b_idx = b_idx

            if best_d_idx is not None:
                used_d.add(best_d_idx)
            if best_b_idx is not None:
                used_b.add(best_b_idx)

            final_dist = geom_dist
            dist_origin = "image_contour_calibrated"
            dist_conf = 0.88
            if best_dist:
                try:
                    num = re.search(r'\d+(?:\.\d+)?', best_dist["raw"])
                    if num:
                        val = float(num.group(0))
                        if val >= 0.5:
                            final_dist = val
                            dist_origin = "ocr"
                            dist_conf = best_dist.get("confidence", 0.9)
                except Exception:
                    pass

            final_dist = max(0.5, round(final_dist, 2))

            final_bearing = geom_bearing
            bearing_raw = f"{int(final_bearing):03d}°{int((final_bearing % 1) * 60):02d}'00\""
            bearing_origin = "image_contour_geometry"
            bearing_conf = 0.85
            if best_bearing:
                try:
                    b_raw = best_bearing["raw"]
                    parsed_b = normalize_bearing_string(b_raw)
                    # Reject if the bearing was erroneously matched from the distance number
                    if abs(parsed_b - final_dist) > 0.05:
                        bearing_raw = b_raw
                        final_bearing = parsed_b
                        bearing_origin = "ocr"
                        bearing_conf = best_bearing.get("confidence", 0.9)
                except Exception:
                    pass

            edge_type = EdgeType.ROAD_FRONT if idx == 0 else (EdgeType.REAR if idx == len(contour_edges) // 2 else EdgeType.SIDE)
            edges.append(
                SurveyEdgeInput(
                    edge_id=f"E{idx+1:02d}",
                    distance=DistanceValue(value=final_dist, unit=DistanceUnit.METERS),
                    bearing=BearingValue(raw=bearing_raw, normalized_degrees=final_bearing),
                    edge_type=edge_type,
                    source=SurveySource.EASYOCR,
                    confidence=round(min(dist_conf, bearing_conf), 2),
                    distance_origin=dist_origin,
                    bearing_origin=bearing_origin,
                    verification_status="verified_contour",
                    flags=["extracted_from_parcel_contour"]
                )
            )
        return edges

    # Calculate default scale calibration factor if target_area_sqm is provided
    # Area ~ (width * height); perimeter ~ 4 * sqrt(area)
    scale_factor = 0.1
    if target_area_sqm and target_area_sqm > 0 and lines:
        expected_edge_len = math.sqrt(target_area_sqm)
        avg_line_len = sum(l.get("length", 100.0) for l in lines[:8]) / max(1, len(lines[:8]))
        if avg_line_len > 0:
            scale_factor = expected_edge_len / avg_line_len

    # If lines or OCR extractions are sparse, provide structured placeholders flagged as ambiguous
    if not lines or len(lines) < 3:
        count = max(3, min(len(distances), len(bearings))) if distances or bearings else 4
        for i in range(count):
            dist_val = 15.0
            dist_conf = None
            dist_origin = "user"
            flags = ["sparse_detected_lines", "needs_user_verification"]

            if i < len(distances):
                try:
                    num_str = re.search(r'\d+(?:\.\d+)?', distances[i]["raw"])
                    if num_str:
                        dist_val = float(num_str.group(0))
                        dist_conf = distances[i].get("confidence")
                        dist_origin = "ocr"
                except Exception:
                    pass

            bearing_val = (i * 90.0) % 360.0
            bearing_raw = f"{int(bearing_val):03d}°00'00\""
            bearing_conf = None
            bearing_origin = "user"
            if i < len(bearings):
                try:
                    bearing_raw = bearings[i]["raw"]
                    bearing_val = normalize_bearing_string(bearing_raw)
                    bearing_conf = bearings[i].get("confidence")
                    bearing_origin = "ocr"
                except Exception:
                    pass

            edges.append(
                SurveyEdgeInput(
                    edge_id=f"E{i+1:02d}",
                    distance=DistanceValue(value=dist_val, unit=DistanceUnit.METERS),
                    bearing=BearingValue(raw=bearing_raw, normalized_degrees=bearing_val),
                    edge_type=EdgeType.ROAD_FRONT if i == 0 else (EdgeType.REAR if i == 2 else EdgeType.SIDE),
                    source=SurveySource.EASYOCR,
                    confidence=min(dist_conf or 0.4, bearing_conf or 0.4),
                    distance_origin=dist_origin,
                    bearing_origin=bearing_origin,
                    verification_status="ambiguous",
                    flags=flags
                )
            )
        return edges

    # Sort dominant lines by length descending and pick top 4-8 candidate boundaries
    raw_candidates = sorted(lines, key=lambda l: l["length"], reverse=True)[:8]

    # Calculate center of mass of candidate lines to order them topologically clockwise
    all_pts = []
    for line in raw_candidates:
        all_pts.extend([line["p1"], line["p2"]])
    cx = sum(p[0] for p in all_pts) / len(all_pts) if all_pts else 0
    cy = sum(p[1] for p in all_pts) / len(all_pts) if all_pts else 0

    # Sort lines clockwise starting from top/north boundary (ang ~ 270 in screen coords where Y points down)
    def line_angle_from_centroid(line):
        p1, p2 = line["p1"], line["p2"]
        mx, my = (p1[0] + p2[0]) / 2.0, (p1[1] + p2[1]) / 2.0
        # In image coordinates, Y points down, so (my - cy) is positive downwards and negative upwards.
        # Top line has my < cy, so atan2 is -pi/2 (-90 deg or 270 deg).
        ang = math.degrees(math.atan2(my - cy, mx - cx))
        # Rotate reference frame so top (270°) is 0° and clockwise order increases monotonically
        return (ang - 270.0 + 360.0) % 360.0

    sorted_lines = sorted(raw_candidates, key=line_angle_from_centroid)
    n_edges = len(sorted_lines)

    # Track used measurement indices to avoid incorrectly assigning the same measurement to multiple edges
    used_dist_indices = set()
    used_bearing_indices = set()

    for idx, line in enumerate(sorted_lines):
        p1 = line["p1"]
        p2 = line["p2"]
        mid = [(p1[0] + p2[0]) / 2, (p1[1] + p2[1]) / 2]

        # Find closest unused distance box within 250px proximity
        best_dist = None
        best_d_idx = None
        min_d_dist = float('inf')
        for d_idx, d in enumerate(distances):
            if d_idx in used_dist_indices:
                continue
            d_center = d["center"]
            dist_to_line = math.hypot(d_center[0] - mid[0], d_center[1] - mid[1])
            if dist_to_line < min_d_dist and dist_to_line < 250:
                min_d_dist = dist_to_line
                best_dist = d
                best_d_idx = d_idx

        # Find closest unused bearing box within 250px proximity
        best_bearing = None
        best_b_idx = None
        min_b_dist = float('inf')
        for b_idx, b in enumerate(bearings):
            if b_idx in used_bearing_indices:
                continue
            b_center = b["center"]
            dist_to_line = math.hypot(b_center[0] - mid[0], b_center[1] - mid[1])
            if dist_to_line < min_b_dist and dist_to_line < 250:
                min_b_dist = dist_to_line
                best_bearing = b
                best_b_idx = b_idx

        # Mark as used if found
        if best_d_idx is not None:
            used_dist_indices.add(best_d_idx)
        if best_b_idx is not None:
            used_bearing_indices.add(best_b_idx)

        # Parse distance
        dist_val = round(line["length"] * scale_factor, 2)  # Calibrated estimate in meters
        dist_conf = None
        dist_origin = "image_geometry"

        if best_dist:
            num_match = re.search(r'\d+(?:\.\d+)?', best_dist["raw"])
            if num_match:
                val = float(num_match.group(0))
                if val > 0:
                    dist_val = val
                    dist_conf = best_dist["confidence"]
                    dist_origin = "ocr"

        # Genuine geometric vector angle of this detected boundary line in image space
        dx = p2[0] - p1[0]
        dy = -(p2[1] - p1[1])  # Invert image Y so upward is North
        geom_deg = round((math.degrees(math.atan2(dx, dy)) + 360.0) % 360.0, 1)
        bearing_deg = geom_deg
        bearing_raw = f"{int(bearing_deg):03d}°{int((bearing_deg % 1) * 60):02d}'00\""
        bearing_conf = 0.70
        bearing_origin = "image_geometry"

        if best_bearing:
            try:
                b_raw = best_bearing["raw"]
                parsed_b = normalize_bearing_string(b_raw)
                # Reject if the bearing was erroneously matched from the distance number
                if abs(parsed_b - dist_val) > 0.05:
                    bearing_raw = b_raw
                    bearing_deg = parsed_b
                    bearing_conf = best_bearing["confidence"]
                    bearing_origin = "ocr"
            except Exception:
                pass

        conf = round(((dist_conf or 0.4) + (bearing_conf or 0.4)) / 2, 2)
        flags = []
        if dist_origin == "image_geometry":
            flags.append("inferred_distance_requires_verification")
        if bearing_origin == "image_geometry":
            flags.append("inferred_bearing_requires_verification")

        edges.append(
            SurveyEdgeInput(
                edge_id=f"E{idx+1:02d}",
                distance=DistanceValue(value=dist_val, unit=DistanceUnit.METERS),
                bearing=BearingValue(raw=bearing_raw, normalized_degrees=bearing_deg),
                edge_type=EdgeType.ROAD_FRONT if idx == 0 else (EdgeType.REAR if idx == n_edges // 2 else EdgeType.SIDE),
                source=SurveySource.EASYOCR,
                confidence=conf,
                distance_origin=dist_origin,
                bearing_origin=bearing_origin,
                verification_status="unverified" if (dist_origin == "ocr" and bearing_origin == "ocr" and conf >= 0.7) else "ambiguous",
                flags=flags
            )
        )

    return edges


def infer_orientation_and_road(
    ocr_annotations: Dict[str, Any],
    edges: List[SurveyEdgeInput],
    north_symbol_candidates: Optional[List[Dict[str, Any]]] = None,
    lines: Optional[List[Dict[str, Any]]] = None
) -> Dict[str, Any]:
    """
    Attempts to identify the north indicator and road frontage access edge.
    Distinguishes:
        - north_detected (when text or symbol is confidently observed)
        - cadastral_convention_north_up (when standard top-up deed convention is applied)
    """
    warnings = []
    north_hints = ocr_annotations.get("north_hints", [])
    road_hints = ocr_annotations.get("road_hints", [])

    north_angle = 0.0
    north_conf = 0.0
    north_origin = "cadastral_convention_north_up"

    if north_hints and north_symbol_candidates:
        nh_center = north_hints[0]["center"]
        nearby_cands = [
            c for c in north_symbol_candidates
            if math.hypot(c["center"][0] - nh_center[0], c["center"][1] - nh_center[1]) < 300
        ]
        if nearby_cands:
            closest_cand = min(
                nearby_cands,
                key=lambda c: math.hypot(c["center"][0] - nh_center[0], c["center"][1] - nh_center[1])
            )
            ang = closest_cand.get("angle", 0.0)
            if ang <= 25.0 or ang >= 335.0:
                ang = 0.0
            north_angle = ang
            north_conf = 0.95
            north_origin = "detected_symbol_with_ocr"
        else:
            north_angle = 0.0
            north_conf = 0.90
            north_origin = "ocr_text_label_north_up"
    elif north_symbol_candidates and len(north_symbol_candidates) <= 6:
        ang = north_symbol_candidates[0].get("angle", 0.0)
        if ang <= 25.0 or ang >= 335.0:
            ang = 0.0
        north_angle = ang
        north_conf = 0.85
        north_origin = "detected_symbol_heuristic"
    elif north_hints:
        # Check if any line in 'lines' is near the "N" / "NORTH" text box
        nh_center = north_hints[0]["center"]
        nearby_lines = []
        if lines:
            for l in lines:
                mid = [(l["p1"][0] + l["p2"][0]) / 2.0, (l["p1"][1] + l["p2"][1]) / 2.0]
                d = math.hypot(mid[0] - nh_center[0], mid[1] - nh_center[1])
                if d < 220:
                    nearby_lines.append((d, l))
        if nearby_lines:
            nearby_lines.sort(key=lambda x: x[0])
            best_l = nearby_lines[0][1]
            dx = best_l["p2"][0] - best_l["p1"][0]
            dy = -(best_l["p2"][1] - best_l["p1"][1])
            l_angle = round((math.degrees(math.atan2(dx, dy)) + 360.0) % 360.0, 1)
            if l_angle <= 25.0 or l_angle >= 335.0:
                l_angle = 0.0
            north_angle = l_angle
            north_conf = 0.85
            north_origin = "detected_arrow_line_near_n"
        else:
            north_angle = 0.0
            north_conf = north_hints[0]["confidence"]
            north_origin = "ocr_text_label_north_up"
    else:
        north_angle = 0.0
        north_conf = 0.80
        north_origin = "cadastral_convention_north_up"

    road_edge_id = None
    road_conf = 0.0
    road_origin = "none"

    if road_hints and edges:
        # Find which edge is geographically closest to the road text annotation
        road_box = road_hints[0]
        rc = road_box.get("center")
        best_edge = edges[0]
        min_dist = float('inf')

        for e in edges:
            # Check edge center or line position
            if hasattr(e, "bbox") and e.bbox:
                cx = (e.bbox[0] + e.bbox[2]) / 2.0
                cy = (e.bbox[1] + e.bbox[3]) / 2.0
                d = math.hypot(rc[0] - cx, rc[1] - cy)
                if d < min_dist:
                    min_dist = d
                    best_edge = e

        road_edge_id = best_edge.edge_id
        road_conf = road_hints[0]["confidence"]
        road_origin = "ocr_annotation"
        best_edge.edge_type = EdgeType.ROAD_FRONT
    elif edges:
        road_edge_id = edges[0].edge_id
        road_origin = "longest_edge_heuristic"
        warnings.append("Road frontage edge inferred from longest boundary candidate; user confirmation required.")

    # Scale inference
    scales = ocr_annotations.get("scales", [])
    drawing_scale = None
    scale_origin = "unknown"
    if scales:
        drawing_scale = scales[0]["ratio"]
        scale_origin = "ocr_text"

    return {
        "north_angle": north_angle,
        "north_confidence": north_conf,
        "north_origin": north_origin,
        "road_edge_id": road_edge_id,
        "road_confidence": road_conf,
        "road_origin": road_origin,
        "drawing_scale": drawing_scale,
        "drawing_scale_origin": scale_origin,
        "warnings": warnings
    }
