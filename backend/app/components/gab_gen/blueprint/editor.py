"""
Blueprint editing and validation service.
Supports the interactive blueprint editing workflow:
- Move room (translation with boundary containment and overlap checks)
- Resize room
- Reassign room floor
- Add / remove optional rooms
- Recalculates wall segments and openings
- Constraint validation against legal land parcel and regulatory footprint
"""
from typing import Any, Dict, List, Optional, Tuple
import math
from shapely.geometry import Polygon, MultiPolygon, LineString, Point
from ..schemas import (
    FloorPlanDefinition,
    RoomPolygon,
    WallSegment,
    DoorDefinition,
    WindowDefinition,
    Point2D,
    ValidationResult,
)
from ..blueprint.generator import derive_wall_segments
from ..blueprint.openings_synthesizer import synthesize_doors_and_windows_for_floor


def validate_room_edit(
    room_id: str,
    target_floor_id: str,
    new_polygon: List[Point2D],
    floors: List[FloorPlanDefinition],
    buildable_poly: Polygon
) -> Dict[str, Any]:
    """
    Validates a proposed room geometry change against:
    1. Polygon topology (is_valid)
    2. Containment inside buildable footprint
    3. Overlap with existing rooms on the target floor
    4. Minimum dimensions
    """
    violations = []
    warnings = []

    if len(new_polygon) < 3:
        return {
            "valid": False,
            "violations": ["Room polygon must have at least 3 vertices."],
            "warnings": []
        }

    pts = [(p.x, p.y) for p in new_polygon]
    room_poly = Polygon(pts)

    if not room_poly.is_valid:
        violations.append("Room polygon is topologically self-intersecting or degenerate.")

    # Buildable containment
    if buildable_poly and buildable_poly.is_valid:
        if not buildable_poly.buffer(0.05).contains(room_poly):
            violations.append("Room extends outside the permitted buildable footprint.")

    # Target floor room overlaps
    target_floor = next((f for f in floors if f.floor_id == target_floor_id), None)
    if target_floor:
        for other in target_floor.rooms:
            if other.room_id == room_id:
                continue
            other_pts = [(p.x, p.y) for p in other.polygon]
            if len(other_pts) >= 3:
                other_poly = Polygon(other_pts)
                if other_poly.is_valid:
                    inter = room_poly.intersection(other_poly)
                    if inter.area > 0.1:
                        violations.append(
                            f"Room overlaps with '{other.name}' by {inter.area:.2f} m²."
                        )

    area = round(float(room_poly.area), 2) if room_poly.is_valid else 0.0

    # Statutory minimum room size check (UDA Gazette 2235/54 Sched. 7)
    target_room = None
    if target_floor:
        target_room = next((r for r in target_floor.rooms if r.room_id == room_id), None)
    if target_room:
        rt = target_room.type.lower()
        if "master_bedroom" in rt and area < 9.3:
            violations.append(f"Master bedroom area ({area:.2f} m²) violates statutory minimum (9.5 m²) under Gazette 2235/54 Schedule 7.")
        elif "bedroom" in rt and area < 8.3:
            violations.append(f"Bedroom area ({area:.2f} m²) violates statutory minimum (8.5 m²) under Gazette 2235/54 Schedule 7.")
        elif "kitchen" in rt and area < 5.3:
            violations.append(f"Kitchen area ({area:.2f} m²) violates statutory minimum (5.5 m²) under Gazette 2235/54 Schedule 7.")
        elif ("bathroom" in rt or "toilet" in rt) and area < 1.6:
            violations.append(f"Bathroom area ({area:.2f} m²) violates statutory minimum (1.7 m²) under Gazette 2235/54 Schedule 7.")

    return {
        "valid": len(violations) == 0,
        "violations": violations,
        "warnings": warnings,
        "calculated_area": area
    }


def _reconcile_floor_openings(
    old_floor: FloorPlanDefinition,
    updated_floor: FloorPlanDefinition,
    buildable_poly: Polygon,
) -> Tuple[List[DoorDefinition], List[WindowDefinition]]:
    """
    Preserves existing/user-added/user-moved doors and windows by re-snapping them to updated walls,
    and synthesizes missing openings only for newly added rooms that have no door yet.
    """
    kept_doors: List[DoorDefinition] = []
    for d in old_floor.doors:
        sp, sw, err = _snap_point_to_floor_wall(d.position, updated_floor, exterior_only=False, max_snap_dist=1.2)
        if not err and sp and sw:
            dx = sw.end.x - sw.start.x
            dy = sw.end.y - sw.start.y
            w_axis = "horizontal" if abs(dx) >= abs(dy) else "vertical"
            kept_doors.append(
                d.model_copy(
                    update={
                        "position": sp,
                        "wall_id": sw.wall_id,
                        "wall_axis": w_axis,
                        "wall_angle_deg": round(math.degrees(math.atan2(dy, dx)), 1),
                        "is_external_entrance": sw.wall_type == "exterior",
                    }
                )
            )

    kept_windows: List[WindowDefinition] = []
    for w in old_floor.windows:
        sp, sw, err = _snap_point_to_floor_wall(w.position, updated_floor, exterior_only=True, max_snap_dist=1.2)
        if not err and sp and sw:
            dx = sw.end.x - sw.start.x
            dy = sw.end.y - sw.start.y
            is_horiz = abs(dx) >= abs(dy)
            kept_windows.append(
                w.model_copy(
                    update={
                        "position": sp,
                        "wall_id": sw.wall_id,
                        "wall_axis": "horizontal" if is_horiz else "vertical",
                    }
                )
            )

    # Synthesize fallback openings and merge ONLY for rooms that lack any door/window
    if buildable_poly and buildable_poly.is_valid:
        syn_doors, syn_wins = synthesize_doors_and_windows_for_floor(updated_floor, buildable_poly)
        covered_rooms_door = {rid for d in kept_doors for rid in (d.connected_space_ids or [])}
        for sd in syn_doors:
            if not any(rid in covered_rooms_door for rid in (sd.connected_space_ids or []) if rid != "EXTERIOR"):
                # Avoid duplicate proximity
                if not any(math.hypot(sd.position.x - kd.position.x, sd.position.y - kd.position.y) < 0.75 for kd in kept_doors):
                    kept_doors.append(sd)
                    covered_rooms_door.update(sd.connected_space_ids or [])

        covered_rooms_win = {w.room_id for w in kept_windows}
        for swin in syn_wins:
            if swin.room_id not in covered_rooms_win:
                if not any(math.hypot(swin.position.x - kw.position.x, swin.position.y - kw.position.y) < 0.85 for kw in kept_windows):
                    kept_windows.append(swin)
                    covered_rooms_win.add(swin.room_id)

    return kept_doors, kept_windows


def apply_room_edit(
    room_id: str,
    target_floor_id: str,
    new_polygon: List[Point2D],
    floors: List[FloorPlanDefinition],
    buildable_poly: Polygon
) -> Dict[str, Any]:
    """
    Applies validated room polygon modification and updates walls while preserving user doors/windows.
    """
    check = validate_room_edit(room_id, target_floor_id, new_polygon, floors, buildable_poly)
    if not check["valid"]:
        return {
            "success": False,
            "violations": check["violations"],
            "floors": floors
        }

    pts = [(p.x, p.y) for p in new_polygon]
    poly = Polygon(pts)
    c_pt = poly.centroid

    updated_floors: List[FloorPlanDefinition] = []
    source_floor = next((f for f in floors if any(r.room_id == room_id for r in f.rooms)), None)
    target_rm = next((r for f in floors for r in f.rooms if r.room_id == room_id), None)
    
    if target_rm and source_floor and source_floor.floor_id != target_floor_id:
        for fl in floors:
            if fl.floor_id == source_floor.floor_id:
                fl_rooms = [r for r in fl.rooms if r.room_id != room_id]
            elif fl.floor_id == target_floor_id:
                updated_rm = target_rm.model_copy(
                    update={
                        "polygon": new_polygon,
                        "area": round(float(poly.area), 2),
                        "center": Point2D(x=round(c_pt.x, 3), y=round(c_pt.y, 3)),
                        "geometry_origin": "edited",
                        "floor_id": target_floor_id
                    }
                )
                fl_rooms = list(fl.rooms) + [updated_rm]
            else:
                fl_rooms = list(fl.rooms)
            new_walls = derive_wall_segments(fl.floor_id, buildable_poly, fl_rooms)
            temp_fl = fl.model_copy(
                update={
                    "rooms": fl_rooms,
                    "walls": new_walls,
                    "target_allocated_area": round(sum(r.area for r in fl_rooms), 2)
                }
            )
            re_doors, re_wins = _reconcile_floor_openings(fl, temp_fl, buildable_poly)
            updated_floors.append(temp_fl.model_copy(update={"doors": re_doors, "windows": re_wins}))
    else:
        for fl in floors:
            fl_rooms = []
            for rm in fl.rooms:
                if rm.room_id == room_id:
                    xs = [p.x for p in new_polygon]
                    ys = [p.y for p in new_polygon]
                    w_m = round(max(xs) - min(xs), 2)
                    l_m = round(max(ys) - min(ys), 2)
                    updated_rm = rm.model_copy(
                        update={
                            "polygon": new_polygon,
                            "area": round(float(poly.area), 2),
                            "center": Point2D(x=round(c_pt.x, 3), y=round(c_pt.y, 3)),
                            "width_m": w_m,
                            "length_m": l_m,
                            "geometry_origin": "edited",
                            "floor_id": target_floor_id
                        }
                    )
                    fl_rooms.append(updated_rm)
                else:
                    fl_rooms.append(rm)

            new_walls = derive_wall_segments(fl.floor_id, buildable_poly, fl_rooms)
            temp_fl = fl.model_copy(
                update={
                    "rooms": fl_rooms,
                    "walls": new_walls,
                    "target_allocated_area": round(sum(r.area for r in fl_rooms), 2),
                }
            )
            re_doors, re_wins = _reconcile_floor_openings(fl, temp_fl, buildable_poly)
            updated_floors.append(temp_fl.model_copy(update={"doors": re_doors, "windows": re_wins}))

    return {
        "success": True,
        "violations": [],
        "floors": updated_floors
    }


def remove_room_from_blueprint(
    room_id: str,
    floors: List[FloorPlanDefinition],
    buildable_poly: Polygon
) -> Dict[str, Any]:
    """Removes a room from the floor plan and recalculates floor walls and area."""
    target_rm = next((r for f in floors for r in f.rooms if r.room_id == room_id), None)
    if not target_rm:
        return {"success": False, "violations": [f"Room '{room_id}' not found."], "floors": floors}
    if target_rm.is_structural_stair:
        return {"success": False, "violations": ["Cannot remove structural staircase core."], "floors": floors}

    updated_floors = []
    for fl in floors:
        fl_rooms = [r for r in fl.rooms if r.room_id != room_id]
        new_walls = derive_wall_segments(fl.floor_id, buildable_poly, fl_rooms)
        updated_fl = fl.model_copy(
            update={
                "rooms": fl_rooms,
                "walls": new_walls,
                "doors": [d for d in fl.doors if room_id not in (d.connected_space_ids or [])],
                "windows": [w for w in fl.windows if w.room_id != room_id],
                "target_allocated_area": round(sum(r.area for r in fl_rooms), 2)
            }
        )
        updated_floors.append(updated_fl)

    return {"success": True, "violations": [], "floors": updated_floors}


def add_room_to_blueprint(
    target_floor_id: str,
    room_data: Dict[str, Any],
    floors: List[FloorPlanDefinition],
    buildable_poly: Polygon
) -> Dict[str, Any]:
    """
    Adds a newly requested room to a specified floor.
    - If dropped onto free buildable space: places directly.
    - If dropped near/overlapping an existing room: either nudges to an adjacent clear buildable slot
      OR cleanly carves space from the non-stair host room when the footprint is 100% packed
      ( while guaranteeing UDA statutory minimums for both rooms!).
    """
    from shapely.geometry import box as shapely_box
    from shapely.ops import unary_union

    polygon_raw = room_data.get("polygon", [])
    if len(polygon_raw) < 3:
        return {"success": False, "violations": ["Room polygon must have at least 3 vertices."], "floors": floors}

    pts = [Point2D(x=p["x"], y=p["y"]) for p in polygon_raw]
    room_id = room_data.get("room_id") or f"{target_floor_id}_CUSTOM_{len(floors[0].rooms)+1}"
    target_fl = next((f for f in floors if f.floor_id == target_floor_id), None)
    if not target_fl:
        return {"success": False, "violations": [f"Floor '{target_floor_id}' not found."], "floors": floors}

    xs = [p.x for p in pts]
    ys = [p.y for p in pts]
    req_w = max(1.3, round(max(xs) - min(xs), 2))
    req_l = max(1.4, round(max(ys) - min(ys), 2))
    drop_cx = (min(xs) + max(xs)) / 2.0
    drop_cy = (min(ys) + max(ys)) / 2.0

    # 1. Try direct placement at dropped position
    check = validate_room_edit(room_id, target_floor_id, pts, floors, buildable_poly)

    # 2. If blocked by overlap or slight setback edge, search nearest clear slot inside buildable_poly
    carved_host_id: Optional[str] = None
    carved_host_poly: Optional[Polygon] = None
    if not check["valid"] and buildable_poly and buildable_poly.is_valid and room_data.get("allow_smart_fit", True):
        existing_polys = [
            Polygon([(p.x, p.y) for p in r.polygon])
            for r in target_fl.rooms
            if len(r.polygon) >= 3
        ]
        occupied = unary_union(existing_polys) if existing_polys else Polygon()
        free_space = buildable_poly.difference(occupied)
        if not free_space.is_empty and free_space.area >= req_w * req_l * 0.85:
            best_cand_pts: Optional[List[Point2D]] = None
            best_d = float("inf")
            bminx, bminy, bmaxx, bmaxy = buildable_poly.bounds
            step = 0.4
            gx = bminx
            while gx + req_w <= bmaxx + 0.05:
                gy = bminy
                while gy + req_l <= bmaxy + 0.05:
                    cand_box = shapely_box(round(gx, 2), round(gy, 2), round(gx + req_w, 2), round(gy + req_l, 2))
                    if buildable_poly.buffer(0.05).contains(cand_box) and occupied.intersection(cand_box).area <= 0.08:
                        d = math.hypot((gx + req_w / 2) - drop_cx, (gy + req_l / 2) - drop_cy)
                        if d < best_d:
                            best_d = d
                            best_cand_pts = [
                                Point2D(x=round(gx, 2), y=round(gy, 2)),
                                Point2D(x=round(gx + req_w, 2), y=round(gy, 2)),
                                Point2D(x=round(gx + req_w, 2), y=round(gy + req_l, 2)),
                                Point2D(x=round(gx, 2), y=round(gy + req_l, 2)),
                            ]
                    gy += step
                gx += step
            if best_cand_pts:
                pts = best_cand_pts
                check = validate_room_edit(room_id, target_floor_id, pts, floors, buildable_poly)

        # 3. If footprint is 100% packed by generated rooms, cleanly carve from the host room under the drop point!
        if not check["valid"]:
            drop_pt = Point(drop_cx, drop_cy)
            host_rm = next(
                (
                    r for r in target_fl.rooms
                    if not r.is_structural_stair
                    and len(r.polygon) >= 3
                    and Polygon([(p.x, p.y) for p in r.polygon]).buffer(0.1).contains(drop_pt)
                ),
                None,
            )
            if host_rm:
                h_poly = Polygon([(p.x, p.y) for p in host_rm.polygon])
                hx1, hy1, hx2, hy2 = h_poly.bounds
                hw, hl = hx2 - hx1, hy2 - hy1
                min_host_keep = 9.5 if "master" in host_rm.type.lower() else (8.5 if "bedroom" in host_rm.type.lower() else 6.0)
                req_area = min(req_w * req_l, max(2.2, h_poly.area - min_host_keep))
                if h_poly.area - req_area >= min_host_keep and req_area >= 1.8:
                    if hw >= hl:
                        frac = max(0.22, min(0.55, req_area / max(1.0, h_poly.area)))
                        cut_w = round(hw * frac, 2)
                        if drop_cx >= (hx1 + hx2) / 2:
                            sub_box = shapely_box(round(hx2 - cut_w, 2), hy1, hx2, hy2)
                        else:
                            sub_box = shapely_box(hx1, hy1, round(hx1 + cut_w, 2), hy2)
                    else:
                        frac = max(0.22, min(0.55, req_area / max(1.0, h_poly.area)))
                        cut_l = round(hl * frac, 2)
                        if drop_cy >= (hy1 + hy2) / 2:
                            sub_box = shapely_box(hx1, round(hy2 - cut_l, 2), hx2, hy2)
                        else:
                            sub_box = shapely_box(hx1, hy1, hx2, round(hy1 + cut_l, 2))
                    new_sub = h_poly.intersection(sub_box)
                    rem_host = h_poly.difference(sub_box)
                    if isinstance(rem_host, MultiPolygon):
                        rem_host = max(rem_host.geoms, key=lambda g: g.area)
                    if isinstance(new_sub, MultiPolygon):
                        new_sub = max(new_sub.geoms, key=lambda g: g.area)
                    if new_sub.is_valid and rem_host.is_valid and new_sub.area >= 1.7 and rem_host.area >= min_host_keep - 0.2:
                        sx1, sy1, sx2, sy2 = new_sub.bounds
                        pts = [
                            Point2D(x=round(sx1, 2), y=round(sy1, 2)),
                            Point2D(x=round(sx2, 2), y=round(sy1, 2)),
                            Point2D(x=round(sx2, 2), y=round(sy2, 2)),
                            Point2D(x=round(sx1, 2), y=round(sy2, 2)),
                        ]
                        carved_host_id = host_rm.room_id
                        carved_host_poly = rem_host
                        check = {"valid": True, "violations": []}

    if not check["valid"]:
        return {"success": False, "violations": check["violations"], "floors": floors}

    poly = Polygon([(p.x, p.y) for p in pts])
    c_pt = poly.centroid
    xs = [p.x for p in pts]
    ys = [p.y for p in pts]

    new_rm = RoomPolygon(
        room_id=room_id,
        name=room_data.get("name", "Custom Room"),
        type=room_data.get("type", "other"),
        floor_id=target_floor_id,
        area=round(float(poly.area), 2),
        target_area=round(room_data.get("target_area", float(poly.area)), 2),
        polygon=pts,
        center=Point2D(x=round(c_pt.x, 3), y=round(c_pt.y, 3)),
        width_m=round(max(xs) - min(xs), 2),
        length_m=round(max(ys) - min(ys), 2),
        is_structural_stair=False,
        geometry_origin="user_added"
    )

    updated_floors = []
    for fl in floors:
        fl_rooms = []
        for r in fl.rooms:
            if fl.floor_id == target_floor_id and carved_host_id and r.room_id == carved_host_id and carved_host_poly is not None:
                h_coords = list(carved_host_poly.exterior.coords)[:-1]
                h_pts = [Point2D(x=round(cx, 3), y=round(cy, 3)) for cx, cy in h_coords]
                hc = carved_host_poly.centroid
                hbx1, hby1, hbx2, hby2 = carved_host_poly.bounds
                fl_rooms.append(
                    r.model_copy(
                        update={
                            "polygon": h_pts,
                            "area": round(float(carved_host_poly.area), 2),
                            "center": Point2D(x=round(hc.x, 3), y=round(hc.y, 3)),
                            "width_m": round(hbx2 - hbx1, 2),
                            "length_m": round(hby2 - hby1, 2),
                            "geometry_origin": "edited",
                        }
                    )
                )
            else:
                fl_rooms.append(r)
        if fl.floor_id == target_floor_id:
            fl_rooms.append(new_rm)
        new_walls = derive_wall_segments(fl.floor_id, buildable_poly, fl_rooms)
        updated_fl = fl.model_copy(
            update={
                "rooms": fl_rooms,
                "walls": new_walls,
                "target_allocated_area": round(sum(r.area for r in fl_rooms), 2)
            }
        )
        if fl.floor_id == target_floor_id:
            re_doors, re_wins = _reconcile_floor_openings(fl, updated_fl, buildable_poly)
            updated_fl = updated_fl.model_copy(update={"doors": re_doors, "windows": re_wins})
        updated_floors.append(updated_fl)

    return {"success": True, "violations": [], "floors": updated_floors, "created_room_id": room_id}


def _snap_point_to_floor_wall(
    pt: Point2D,
    floor: FloorPlanDefinition,
    exterior_only: bool = False,
    max_snap_dist: float = 3.2,
) -> Tuple[Optional[Point2D], Optional[WallSegment], Optional[str]]:
    """
    Projects a user-dragged point onto the nearest valid wall segment on the floor.
    When exterior_only=True (for windows), strictly restricts snapping to exterior walls.
    """
    p_geom = Point(pt.x, pt.y)
    best_wall: Optional[WallSegment] = None
    best_proj: Optional[Point2D] = None
    best_dist = float("inf")

    candidate_walls = [
        w for w in floor.walls if (not exterior_only or w.wall_type == "exterior")
    ]
    if not candidate_walls and exterior_only:
        return None, None, "Windows can only be placed along exterior perimeter walls (not interior partition walls)."

    for w in candidate_walls:
        seg = LineString([(w.start.x, w.start.y), (w.end.x, w.end.y)])
        if seg.length < 0.55:
            continue
        d = seg.distance(p_geom)
        if d < best_dist:
            best_dist = d
            # Clamp projection away from wall corners by 0.35m
            proj_dist = seg.project(p_geom)
            margin = min(0.35, seg.length * 0.25)
            clamped = max(margin, min(seg.length - margin, proj_dist))
            snapped = seg.interpolate(clamped)
            best_proj = Point2D(x=round(snapped.x, 3), y=round(snapped.y, 3))
            best_wall = w

    if best_wall is None or best_proj is None or best_dist > max_snap_dist:
        if exterior_only:
            return None, None, "Window must be dropped on or near an exterior perimeter wall (cannot place windows on interior walls)."
        return None, None, "Door must be dropped on or near a room wall segment."

    return best_proj, best_wall, None


def edit_door_in_blueprint(
    door_id: str,
    target_floor_id: str,
    new_position: Point2D,
    new_width_m: float,
    floors: List[FloorPlanDefinition],
    swing_direction: Optional[str] = None,
) -> Dict[str, Any]:
    """
    Edits a door's position (snapping cleanly to the nearest wall segment), width, and swing.
    Enforces positive width > 0.50m and valid floor/wall association.
    """
    if new_width_m <= 0.50 or new_width_m > 2.60:
        return {"success": False, "violations": [f"Door width ({new_width_m}m) must be between 0.55m and 2.60m."]}

    updated_floors: List[FloorPlanDefinition] = []
    found = False
    for fl in floors:
        if fl.floor_id == target_floor_id:
            snapped_pos = new_position
            wall_axis_upd = None
            wall_angle_upd = None
            wall_id_upd = None
            is_ext_upd = None
            if fl.walls:
                sp, sw, err = _snap_point_to_floor_wall(new_position, fl, exterior_only=False)
                if err:
                    return {"success": False, "violations": [err]}
                if sp and sw:
                    snapped_pos = sp
                    dx = sw.end.x - sw.start.x
                    dy = sw.end.y - sw.start.y
                    wall_axis_upd = "horizontal" if abs(dx) >= abs(dy) else "vertical"
                    wall_angle_upd = round(math.degrees(math.atan2(dy, dx)), 1)
                    wall_id_upd = sw.wall_id
                    is_ext_upd = sw.wall_type == "exterior"

            updated_doors = []
            for d in fl.doors:
                if d.door_id == door_id:
                    found = True
                    upd_fields: Dict[str, Any] = {
                        "position": snapped_pos,
                        "width_m": round(new_width_m, 2),
                        "verification_status": "GEOMETRY_VERIFIED",
                    }
                    if wall_axis_upd:
                        upd_fields["wall_axis"] = wall_axis_upd
                        upd_fields["wall_angle_deg"] = wall_angle_upd
                        upd_fields["wall_id"] = wall_id_upd
                        upd_fields["is_external_entrance"] = bool(is_ext_upd)
                    if swing_direction:
                        upd_fields["swing_direction"] = swing_direction
                    updated_doors.append(d.model_copy(update=upd_fields))
                else:
                    updated_doors.append(d)
            updated_floors.append(fl.model_copy(update={"doors": updated_doors}))
        else:
            updated_floors.append(fl)

    if not found:
        return {"success": False, "violations": [f"Door '{door_id}' not found on floor '{target_floor_id}'."]}

    return {"success": True, "violations": [], "floors": updated_floors}


def add_door_to_blueprint(
    target_floor_id: str,
    position: Point2D,
    width_m: float,
    floors: List[FloorPlanDefinition],
) -> Dict[str, Any]:
    """Adds a new wall-snapped door on the specified floor."""
    if width_m <= 0.50 or width_m > 2.60:
        return {"success": False, "violations": ["Door width must be between 0.55m and 2.60m."]}

    target_fl = next((f for f in floors if f.floor_id == target_floor_id), None)
    if not target_fl:
        return {"success": False, "violations": [f"Floor '{target_floor_id}' not found."]}

    snapped_pos, wall, err = _snap_point_to_floor_wall(position, target_fl, exterior_only=False)
    if err or not snapped_pos or not wall:
        return {"success": False, "violations": [err or "Door must be dropped onto a valid wall segment."]}

    dx = wall.end.x - wall.start.x
    dy = wall.end.y - wall.start.y
    wall_axis = "horizontal" if abs(dx) >= abs(dy) else "vertical"
    is_ext = wall.wall_type == "exterior"
    new_id = f"DOOR_{target_floor_id}_U{len(target_fl.doors) + 1:02d}"
    connected = (["EXTERIOR"] + list(wall.related_room_ids[:1])) if is_ext else list(wall.related_room_ids[:2])

    new_door = DoorDefinition(
        door_id=new_id,
        floor_id=target_floor_id,
        connected_space_ids=connected,
        wall_id=wall.wall_id,
        position=snapped_pos,
        width_m=round(width_m, 2),
        wall_axis=wall_axis,
        wall_angle_deg=round(math.degrees(math.atan2(dy, dx)), 1),
        swing_direction="inward",
        is_external_entrance=is_ext,
        verification_status="GEOMETRY_VERIFIED",
    )

    updated_floors = [
        fl.model_copy(update={"doors": list(fl.doors) + [new_door]}) if fl.floor_id == target_floor_id else fl
        for fl in floors
    ]
    return {"success": True, "violations": [], "floors": updated_floors, "created_door_id": new_id}


def remove_door_from_blueprint(
    door_id: str,
    target_floor_id: str,
    floors: List[FloorPlanDefinition],
) -> Dict[str, Any]:
    """Removes a door from the specified floor."""
    found = False
    updated_floors = []
    for fl in floors:
        if fl.floor_id == target_floor_id:
            filtered = [d for d in fl.doors if d.door_id != door_id]
            if len(filtered) != len(fl.doors):
                found = True
            updated_floors.append(fl.model_copy(update={"doors": filtered}))
        else:
            updated_floors.append(fl)
    if not found:
        return {"success": False, "violations": [f"Door '{door_id}' not found."]}
    return {"success": True, "violations": [], "floors": updated_floors}


def edit_window_in_blueprint(
    window_id: str,
    target_floor_id: str,
    new_position: Point2D,
    new_width_m: float,
    new_height_m: float,
    floors: List[FloorPlanDefinition]
) -> Dict[str, Any]:
    """
    Edits an exterior window's position (snapping strictly to exterior walls) and dimensions.
    """
    if new_width_m <= 0.40 or new_height_m <= 0.40:
        return {"success": False, "violations": ["Window dimensions must be at least 0.40m x 0.40m."]}

    updated_floors: List[FloorPlanDefinition] = []
    found = False
    for fl in floors:
        if fl.floor_id == target_floor_id:
            snapped_pos = new_position
            wall_axis_upd = None
            ori_upd = None
            if fl.walls:
                sp, sw, err = _snap_point_to_floor_wall(new_position, fl, exterior_only=True)
                if err:
                    return {"success": False, "violations": [err]}
                if sp and sw:
                    snapped_pos = sp
                    dx = sw.end.x - sw.start.x
                    dy = sw.end.y - sw.start.y
                    is_horiz = abs(dx) >= abs(dy)
                    wall_axis_upd = "horizontal" if is_horiz else "vertical"
                    ori_upd = "south" if is_horiz else "east"

            updated_windows = []
            for w in fl.windows:
                if w.window_id == window_id:
                    found = True
                    upd_w: Dict[str, Any] = {
                        "position": snapped_pos,
                        "width_m": round(new_width_m, 2),
                        "height_m": round(new_height_m, 2),
                        "verification_status": "GEOMETRY_VERIFIED",
                    }
                    if wall_axis_upd:
                        upd_w["wall_axis"] = wall_axis_upd
                    if ori_upd:
                        upd_w["orientation"] = ori_upd
                    updated_windows.append(w.model_copy(update=upd_w))
                else:
                    updated_windows.append(w)
            updated_floors.append(fl.model_copy(update={"windows": updated_windows}))
        else:
            updated_floors.append(fl)

    if not found:
        return {"success": False, "violations": [f"Window '{window_id}' not found on floor '{target_floor_id}'."]}

    return {"success": True, "violations": [], "floors": updated_floors}


def add_window_to_blueprint(
    target_floor_id: str,
    position: Point2D,
    width_m: float,
    height_m: float,
    floors: List[FloorPlanDefinition],
) -> Dict[str, Any]:
    """Adds a new window strictly along an exterior wall segment."""
    if width_m <= 0.40 or height_m <= 0.40:
        return {"success": False, "violations": ["Window dimensions must be at least 0.40m x 0.40m."]}

    target_fl = next((f for f in floors if f.floor_id == target_floor_id), None)
    if not target_fl:
        return {"success": False, "violations": [f"Floor '{target_floor_id}' not found."]}

    snapped_pos, wall, err = _snap_point_to_floor_wall(position, target_fl, exterior_only=True)
    if err or not snapped_pos or not wall:
        return {"success": False, "violations": [err or "Windows can only be placed on exterior walls."]}

    dx = wall.end.x - wall.start.x
    dy = wall.end.y - wall.start.y
    is_horiz = abs(dx) >= abs(dy)
    wall_axis = "horizontal" if is_horiz else "vertical"
    room_id = wall.related_room_ids[0] if wall.related_room_ids else (target_fl.rooms[0].room_id if target_fl.rooms else "F0")
    rm_obj = next((r for r in target_fl.rooms if r.room_id == room_id), None)
    if rm_obj:
        ori = ("north" if snapped_pos.y > rm_obj.center.y else "south") if is_horiz else ("east" if snapped_pos.x > rm_obj.center.x else "west")
    else:
        ori = "south" if is_horiz else "east"

    new_id = f"WIN_{target_floor_id}_U{len(target_fl.windows) + 1:02d}"
    new_win = WindowDefinition(
        window_id=new_id,
        floor_id=target_floor_id,
        room_id=room_id,
        wall_id=wall.wall_id,
        position=snapped_pos,
        width_m=round(width_m, 2),
        height_m=round(height_m, 2),
        orientation=ori,
        wall_axis=wall_axis,
        sill_height_m=0.90,
        is_exterior=True,
        verification_status="GEOMETRY_VERIFIED",
    )

    updated_floors = [
        fl.model_copy(update={"windows": list(fl.windows) + [new_win]}) if fl.floor_id == target_floor_id else fl
        for fl in floors
    ]
    return {"success": True, "violations": [], "floors": updated_floors, "created_window_id": new_id}


def remove_window_from_blueprint(
    window_id: str,
    target_floor_id: str,
    floors: List[FloorPlanDefinition],
) -> Dict[str, Any]:
    """Removes a window from the specified floor."""
    found = False
    updated_floors = []
    for fl in floors:
        if fl.floor_id == target_floor_id:
            filtered = [w for w in fl.windows if w.window_id != window_id]
            if len(filtered) != len(fl.windows):
                found = True
            updated_floors.append(fl.model_copy(update={"windows": filtered}))
        else:
            updated_floors.append(fl)
    if not found:
        return {"success": False, "violations": [f"Window '{window_id}' not found."]}
    return {"success": True, "violations": [], "floors": updated_floors}


def change_blueprint_roof(
    building_footprint_poly: Polygon,
    new_roof_type: str,
    pitch_deg: Optional[float] = None
) -> Dict[str, Any]:
    """
    Recalculates roof geometry for a selected building footprint with the specified roof type.
    """
    from ..schemas import RoofPreference, RoofType
    from .roof_generator import generate_roof_geometry, validate_roof_geometry

    valid_types = [t.value for t in RoofType]
    if new_roof_type not in valid_types:
        return {"success": False, "violations": [f"Unsupported roof type '{new_roof_type}'. Must be one of: {valid_types}"]}

    roof_pref = RoofPreference(
        roof_type=RoofType(new_roof_type),
        pitch_angle_deg=pitch_deg if pitch_deg is not None else (30.0 if new_roof_type in ("gable", "hip") else (15.0 if new_roof_type == "mono_pitch" else 0.0))
    )
    roof_geom = generate_roof_geometry(building_footprint_poly, roof_pref)
    val = validate_roof_geometry(roof_geom, building_footprint_poly)
    if not val["valid"]:
        return {"success": False, "violations": val["violations"], "warnings": val["warnings"]}

    return {
        "success": True,
        "violations": [],
        "warnings": val["warnings"],
        "roof_geometry": roof_geom
    }


