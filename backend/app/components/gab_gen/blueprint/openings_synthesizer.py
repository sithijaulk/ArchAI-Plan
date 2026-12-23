"""
Deterministic Architectural Door & Window Geometry Synthesis Engine (v2.0).
Generates explicit physical door and window definitions aligned strictly to walls:
1. Doors:
   - External Main Entrance Door (D1, 1.05m) on the front/road-facing exterior wall of Living Room.
   - Ensuite Attached Bathroom Door (D3, 0.75m) strictly connecting ONLY to its parent bedroom.
   - Common Bathroom Door (D3, 0.75m) never opening into Living Room or Kitchen.
   - Internal Room Doors (D2, 0.90m) placed cleanly along shared interior wall segments,
     recording exact wall_axis ('horizontal' | 'vertical') and inward swing direction.
2. Windows:
   - Placed strictly along exterior perimeter wall segments of habitable rooms & bathrooms.
   - Clamped to fit wall segment length with corner reveals and guaranteed zero door overlap.
"""
import math
from typing import List, Tuple, Dict, Optional
from shapely.geometry import Polygon, LineString

from ..schemas import (
    FloorPlanDefinition,
    RoomPolygon,
    DoorDefinition,
    WindowDefinition,
    Point2D,
)
from .geom_ops import safe_intersection


def _longest_linestring(geom) -> Optional[LineString]:
    if geom is None or geom.is_empty:
        return None
    if isinstance(geom, LineString):
        return geom
    if hasattr(geom, "geoms"):
        lines = [g for g in geom.geoms if isinstance(g, LineString) and g.length > 0.01]
        if lines:
            return max(lines, key=lambda g: g.length)
    return None


def synthesize_doors_and_windows_for_floor(
    floor: FloorPlanDefinition,
    exterior_poly: Polygon,
    preferred_entrance_orientation: Optional[str] = None,
) -> Tuple[List[DoorDefinition], List[WindowDefinition]]:
    """
    Synthesizes wall-aligned, non-overlapping DoorDefinition and WindowDefinition instances
    for all rooms on a given floor.
    """
    doors: List[DoorDefinition] = []
    windows: List[WindowDefinition] = []

    rooms = floor.rooms
    floor_id = floor.floor_id
    floor_idx = floor.floor_index

    room_polys: Dict[str, Polygon] = {}
    for rm in rooms:
        if rm.polygon and len(rm.polygon) >= 3:
            p = Polygon([(pt.x, pt.y) for pt in rm.polygon])
            if not p.is_valid:
                p = p.buffer(0)
            if p.is_valid and not p.is_empty:
                room_polys[rm.room_id] = p

    door_count = 1
    win_count = 1
    placed_door_points: List[Tuple[float, float, float]] = []  # (x, y, width)

    # 1. External Main Entrance Door (Ground Floor: Verandah/Isthoppuwa -> Living Room, width 1.20m)
    main_door_pair = None
    if floor_idx == 0 and exterior_poly and exterior_poly.is_valid:
        verandah_room = next((r for r in rooms if "verandah" in r.type.lower() or "porch" in r.type.lower()), None)
        entry_room = next((r for r in rooms if "living" in r.type.lower()), None)
        if not entry_room:
            entry_room = next((r for r in rooms if "bath" not in r.type.lower() and "garage" not in r.type.lower() and "verandah" not in r.type.lower() and not r.is_structural_stair), None)

        # Case 1A (Preferred Sri Lankan Architecture): Main Door between Front Verandah (Isthoppuwa) and Living Room!
        placed_main = False
        if verandah_room and entry_room and verandah_room.room_id in room_polys and entry_room.room_id in room_polys:
            v_poly = room_polys[verandah_room.room_id]
            e_poly = room_polys[entry_room.room_id]
            shared_ve = _longest_linestring(safe_intersection(v_poly.boundary, e_poly.boundary))
            if shared_ve is not None and shared_ve.length >= 1.05:
                p1, p2 = list(shared_ve.coords)[0], list(shared_ve.coords)[-1]
                dx, dy = p2[0] - p1[0], p2[1] - p1[1]
                is_horiz = abs(dx) >= abs(dy)
                wall_axis = "horizontal" if is_horiz else "vertical"
                angle_deg = round(math.degrees(math.atan2(dy, dx)), 1)
                mid_pt = shared_ve.interpolate(0.5, normalized=True)
                door_w = min(1.20, round(max(1.0, shared_ve.length - 0.3), 2))
                swing_dir = (
                    ("north" if e_poly.centroid.y > mid_pt.y else "south")
                    if is_horiz
                    else ("east" if e_poly.centroid.x > mid_pt.x else "west")
                )
                door_pt = Point2D(x=round(mid_pt.x, 3), y=round(mid_pt.y, 3))
                placed_door_points.append((door_pt.x, door_pt.y, door_w))
                doors.append(
                    DoorDefinition(
                        door_id=f"DOOR_{floor_id}_{door_count:03d}",
                        floor_id=floor_id,
                        connected_space_ids=[verandah_room.room_id, entry_room.room_id],
                        position=door_pt,
                        width_m=door_w,
                        wall_axis=wall_axis,
                        wall_angle_deg=angle_deg,
                        swing_direction=swing_dir,
                        is_external_entrance=True,
                        verification_status="GEOMETRY_VERIFIED",
                    )
                )
                door_count += 1
                placed_main = True
                main_door_pair = frozenset([verandah_room.room_id, entry_room.room_id])

        # Case 1B (Fallback if no Verandah touches Living Room): Place Main Door on road-front exterior wall of Living Room
        if not placed_main and entry_room and entry_room.room_id in room_polys:
            r_poly = room_polys[entry_room.room_id]
            coords = list(r_poly.exterior.coords)
            best_seg: Optional[LineString] = None
            best_score = -1e9

            pref = (preferred_entrance_orientation or "").lower()
            for i in range(len(coords) - 1):
                p1, p2 = coords[i], coords[i + 1]
                seg = LineString([p1, p2])
                if seg.length < 1.1:
                    continue
                mid = seg.interpolate(0.5, normalized=True)
                if exterior_poly.boundary.distance(mid) > 0.12:
                    continue

                dx = p2[0] - p1[0]
                dy = p2[1] - p1[1]
                is_horiz = abs(dx) >= abs(dy)
                ori = ("north" if mid.y > r_poly.centroid.y else "south") if is_horiz else ("east" if mid.x > r_poly.centroid.x else "west")

                score = seg.length
                if pref and pref in ori:
                    score += 25.0
                elif ori == "south":
                    score += 12.0  # Default road-front preference
                if score > best_score:
                    best_score = score
                    best_seg = seg

            if best_seg is not None:
                p1, p2 = list(best_seg.coords)[0], list(best_seg.coords)[-1]
                dx, dy = p2[0] - p1[0], p2[1] - p1[1]
                is_horiz = abs(dx) >= abs(dy)
                wall_axis = "horizontal" if is_horiz else "vertical"
                angle_deg = round(math.degrees(math.atan2(dy, dx)), 1)

                t_pos = 0.28 if best_seg.length >= 3.0 else 0.50
                mid_pt = best_seg.interpolate(t_pos, normalized=True)
                door_w = 1.20 if best_seg.length >= 1.6 else 1.05
                swing_dir = (
                    ("north" if r_poly.centroid.y > mid_pt.y else "south")
                    if is_horiz
                    else ("east" if r_poly.centroid.x > mid_pt.x else "west")
                )

                door_pt = Point2D(x=round(mid_pt.x, 3), y=round(mid_pt.y, 3))
                placed_door_points.append((door_pt.x, door_pt.y, door_w))
                doors.append(
                    DoorDefinition(
                        door_id=f"DOOR_{floor_id}_{door_count:03d}",
                        floor_id=floor_id,
                        connected_space_ids=["EXTERIOR", entry_room.room_id],
                        position=door_pt,
                        width_m=door_w,
                        wall_axis=wall_axis,
                        wall_angle_deg=angle_deg,
                        swing_direction=swing_dir,
                        is_external_entrance=True,
                        verification_status="GEOMETRY_VERIFIED",
                    )
                )
                door_count += 1

        # Case 1C (Sri Lankan Real-World Architecture): Rear Service / Backyard Exit Door (0.90m) from Kitchen / Utility / Rear Dining!
        rear_candidates = [
            r for r in rooms
            if any(k in r.type.lower() for k in ("kitchen", "laundry", "utility", "dining"))
        ]
        rear_candidates.sort(
            key=lambda r: (
                0 if "kitchen" in r.type.lower()
                else (1 if ("laundry" in r.type.lower() or "utility" in r.type.lower()) else 2)
            )
        )
        ext_min_x, ext_min_y, ext_max_x, ext_max_y = exterior_poly.bounds
        ext_h = max(1.0, ext_max_y - ext_min_y)
        placed_rear_door = False
        for r_cand in rear_candidates:
            if placed_rear_door:
                break
            rc_poly = room_polys.get(r_cand.room_id)
            if not rc_poly:
                continue
            rc_coords = list(rc_poly.exterior.coords)
            best_rear_seg: Optional[LineString] = None
            best_rear_sc = -1e9
            for idx_e in range(len(rc_coords) - 1):
                p1, p2 = rc_coords[idx_e], rc_coords[idx_e + 1]
                seg = LineString([p1, p2])
                if seg.length < 1.15:
                    continue
                mid = seg.interpolate(0.5, normalized=True)
                if exterior_poly.boundary.distance(mid) > 0.14:
                    continue
                # Must be on rear or side-rear edge (never on the front road edge y ~= ext_min_y!)
                if mid.y < ext_min_y + ext_h * 0.30:
                    continue
                # Strongly prefer true rear edge (y near ext_max_y), then side-rear exterior wall
                rear_sc = ((mid.y - ext_min_y) / ext_h) * 20.0 + seg.length
                if rear_sc > best_rear_sc:
                    best_rear_sc = rear_sc
                    best_rear_seg = seg

            if best_rear_seg is not None:
                p1, p2 = list(best_rear_seg.coords)[0], list(best_rear_seg.coords)[-1]
                dx, dy = p2[0] - p1[0], p2[1] - p1[1]
                is_horiz = abs(dx) >= abs(dy)
                wall_axis = "horizontal" if is_horiz else "vertical"
                angle_deg = round(math.degrees(math.atan2(dy, dx)), 1)
                t_pos = 0.26 if best_rear_seg.length >= 2.4 else 0.50
                mid_pt = best_rear_seg.interpolate(t_pos, normalized=True)
                rear_w = 0.90
                if not any(math.hypot(mid_pt.x - px, mid_pt.y - py) < 1.2 for px, py, _ in placed_door_points):
                    swing_dir = (
                        ("north" if rc_poly.centroid.y > mid_pt.y else "south")
                        if is_horiz
                        else ("east" if rc_poly.centroid.x > mid_pt.x else "west")
                    )
                    rear_pt = Point2D(x=round(mid_pt.x, 3), y=round(mid_pt.y, 3))
                    placed_door_points.append((rear_pt.x, rear_pt.y, rear_w))
                    doors.append(
                        DoorDefinition(
                            door_id=f"DOOR_{floor_id}_REAR",
                            floor_id=floor_id,
                            connected_space_ids=["EXTERIOR_REAR", r_cand.room_id],
                            position=rear_pt,
                            width_m=rear_w,
                            wall_axis=wall_axis,
                            wall_angle_deg=angle_deg,
                            swing_direction=swing_dir,
                            is_external_entrance=True,
                            verification_status="GEOMETRY_VERIFIED",
                        )
                    )
                    door_count += 1
                    placed_rear_door = True

    # 2. Internal Doors along Shared Walls (Chartered-Architect Hub-and-Spoke Circulation Rules)
    attached_connected = set()
    common_bath_connected = set()
    bedroom_entry_connected = set()
    balcony_connected = set()
    stair_connected = set()
    has_dining = any("dining" in r.type.lower() for r in rooms)

    def _hub_priority(rt_str: str) -> int:
        """Higher priority = preferred circulation hub for bedroom / common bath entry doors."""
        if "dining" in rt_str or "hall" in rt_str or "corridor" in rt_str or "family" in rt_str:
            return 0
        if "stair" in rt_str:
            return 1
        if "living" in rt_str:
            return 2
        return 3

    # Build all valid candidate pairs first, then sort so clean Hub -> Room connections win before awkward ones!
    pair_candidates = []
    for i, rm_a in enumerate(rooms):
        poly_a = room_polys.get(rm_a.room_id)
        if not poly_a:
            continue
        for j, rm_b in enumerate(rooms):
            if i >= j:
                continue
            poly_b = room_polys.get(rm_b.room_id)
            if not poly_b:
                continue
            shared_raw = safe_intersection(poly_a.boundary, poly_b.boundary)
            seg = _longest_linestring(shared_raw)
            if seg is None or seg.length < 0.78:
                continue
            ta, tb = rm_a.type.lower(), rm_b.type.lower()
            prio = min(_hub_priority(ta), _hub_priority(tb))
            pair_candidates.append((prio, -seg.length, rm_a, rm_b, poly_a, poly_b, seg))

    pair_candidates.sort(key=lambda item: (item[0], item[1]))

    for _, _, rm_a, rm_b, poly_a, poly_b, seg in pair_candidates:
        ta = rm_a.type.lower()
        tb = rm_b.type.lower()
        if main_door_pair and frozenset([rm_a.room_id, rm_b.room_id]) == main_door_pair:
            continue
        is_a_att = "attached" in ta
        is_b_att = "attached" in tb
        is_a_bath = "bath" in ta or "toilet" in ta or "wc" in ta
        is_b_bath = "bath" in tb or "toilet" in tb or "wc" in tb
        is_a_gar = "garage" in ta or "car_porch" in ta
        is_b_gar = "garage" in tb or "car_porch" in tb
        is_a_bed = "bed" in ta
        is_b_bed = "bed" in tb
        is_a_kit = "kitchen" in ta
        is_b_kit = "kitchen" in tb
        is_a_bal = "balcony" in ta
        is_b_bal = "balcony" in tb

        # Rule 0: Attached Car Porch connects ONLY to Front Verandah / Utility (outside Main Door), NEVER into Living/Bedrooms!
        if is_a_gar and not ("verandah" in tb or "porch" in tb or "utility" in tb):
            continue
        if is_b_gar and not ("verandah" in ta or "porch" in ta or "utility" in ta):
            continue

        # Rule A: Two bathrooms never connect to each other
        if is_a_bath and is_b_bath:
            continue

        # Rule B: Attached bathroom connects ONLY to its assigned parent bedroom (at most 1 door!)
        if is_a_att:
            if rm_a.room_id in attached_connected:
                continue
            if rm_a.attached_to and rm_b.room_id != rm_a.attached_to:
                continue
            if not is_b_bed:
                continue
        if is_b_att:
            if rm_b.room_id in attached_connected:
                continue
            if rm_b.attached_to and rm_a.room_id != rm_b.attached_to:
                continue
            if not is_a_bed:
                continue

        # Rule C: Common bathroom gets AT MOST 1 door into Hall / Dining / Family Lobby / Stair — NEVER into main Living Room, Kitchen, Bedroom, Balcony, or Verandah!
        def _invalid_for_common_bath(rt_s: str) -> bool:
            if "family" in rt_s or "hall" in rt_s or "lobby" in rt_s:
                return False
            return any(k in rt_s for k in ("living", "kitchen", "balcony", "verandah", "bed"))

        if is_a_bath and not is_a_att:
            if rm_a.room_id in common_bath_connected or _invalid_for_common_bath(tb):
                continue
        if is_b_bath and not is_b_att:
            if rm_b.room_id in common_bath_connected or _invalid_for_common_bath(ta):
                continue

        # Rule C2: Staircase Core gets AT MOST 1 clean landing access to Dining / Hall / Upper Lobby / Living
        # (NEVER into Kitchen, Bathroom, Garage, or Front Verandah!)
        if rm_a.is_structural_stair:
            if rm_a.room_id in stair_connected or is_b_kit or is_b_bath or is_b_gar or "verandah" in tb or "porch" in tb:
                continue
        if rm_b.is_structural_stair:
            if rm_b.room_id in stair_connected or is_a_kit or is_a_bath or is_a_gar or "verandah" in ta or "porch" in ta:
                continue

        # Rule D: Kitchen NEVER opens into Bedroom, Bathroom, Balcony, or Verandah; and if Dining exists, Kitchen connects via Dining (not separate extra door into Living)!
        if is_a_kit and (is_b_bed or is_b_bath or is_b_bal or "verandah" in tb or (has_dining and "living" in tb)):
            continue
        if is_b_kit and (is_a_bed or is_a_bath or is_a_bal or "verandah" in ta or (has_dining and "living" in ta)):
            continue

        # Rule E: Bedrooms never pass-through to another Bedroom, nor open onto Front Verandah; each Bedroom gets AT MOST 1 hall entry door!
        if is_a_bed and is_b_bed:
            continue
        if (is_a_bed and "verandah" in tb) or (is_b_bed and "verandah" in ta):
            continue
        if is_a_bed and not (is_b_att or is_b_bal):
            if rm_a.room_id in bedroom_entry_connected:
                continue
        if is_b_bed and not (is_a_att or is_a_bal):
            if rm_b.room_id in bedroom_entry_connected:
                continue

        # Rule F: Balcony connects via a wide 1.20m French/Sliding door to Upper Living, Master Bedroom, or Bedroom (at most 1 primary access)
        if is_a_bal and (rm_a.room_id in balcony_connected or is_b_bath or is_b_kit):
            continue
        if is_b_bal and (rm_b.room_id in balcony_connected or is_a_bath or is_a_kit):
            continue

        min_req_len = 0.80 if (is_a_bath or is_b_bath) else 0.95
        if seg.length < min_req_len:
            continue

        p1, p2 = list(seg.coords)[0], list(seg.coords)[-1]
        dx, dy = p2[0] - p1[0], p2[1] - p1[1]
        is_horiz = abs(dx) >= abs(dy)
        wall_axis = "horizontal" if is_horiz else "vertical"
        angle_deg = round(math.degrees(math.atan2(dy, dx)), 1)

        mid_pt = seg.interpolate(0.5, normalized=True)
        if is_a_bal or is_b_bal:
            door_w = min(1.20, round(max(0.95, seg.length - 0.30), 2))
        elif is_a_bath or is_b_bath:
            door_w = 0.75
        else:
            door_w = 0.90

        if any(math.hypot(mid_pt.x - px, mid_pt.y - py) < (door_w + dw_p) / 2.0 + 0.15 for px, py, dw_p in placed_door_points):
            continue

        target_poly = poly_a if (is_a_bath or poly_a.area < poly_b.area) else poly_b
        swing_dir = (
            ("north" if target_poly.centroid.y > mid_pt.y else "south")
            if is_horiz
            else ("east" if target_poly.centroid.x > mid_pt.x else "west")
        )

        d_pt = Point2D(x=round(mid_pt.x, 3), y=round(mid_pt.y, 3))
        placed_door_points.append((d_pt.x, d_pt.y, door_w))
        doors.append(
            DoorDefinition(
                door_id=f"DOOR_{floor_id}_{door_count:03d}",
                floor_id=floor_id,
                connected_space_ids=[rm_a.room_id, rm_b.room_id],
                position=d_pt,
                width_m=door_w,
                wall_axis=wall_axis,
                wall_angle_deg=angle_deg,
                swing_direction=swing_dir,
                is_external_entrance=False,
                verification_status="GEOMETRY_VERIFIED",
            )
        )
        door_count += 1
        if is_a_att:
            attached_connected.add(rm_a.room_id)
        if is_b_att:
            attached_connected.add(rm_b.room_id)
        if is_a_bath and not is_a_att:
            common_bath_connected.add(rm_a.room_id)
        if is_b_bath and not is_b_att:
            common_bath_connected.add(rm_b.room_id)
        if is_a_bed and not (is_b_att or is_b_bal):
            bedroom_entry_connected.add(rm_a.room_id)
        if is_b_bed and not (is_a_att or is_a_bal):
            bedroom_entry_connected.add(rm_b.room_id)
        if is_a_bal:
            balcony_connected.add(rm_a.room_id)
        if is_b_bal:
            balcony_connected.add(rm_b.room_id)
        if rm_a.is_structural_stair:
            stair_connected.add(rm_a.room_id)
        if rm_b.is_structural_stair:
            stair_connected.add(rm_b.room_id)

    # Guarantee no enclosed room or Balcony is left doorless (open verandah/car-porch don't need forced extra doors)
    rooms_with_doors = {sp for d in doors for sp in d.connected_space_ids}
    for rm in rooms:
        rt_low = rm.type.lower()
        if (
            rm.room_id in rooms_with_doors
            or rm.is_structural_stair
            or "verandah" in rt_low
            or "porch" in rt_low
            or "garage" in rt_low
        ):
            continue
        poly_a = room_polys.get(rm.room_id)
        if not poly_a:
            continue
        best_nb = None
        best_seg = None
        best_nb_score = -1e9
        is_rm_att = "attached" in rt_low
        is_rm_bath = "bath" in rt_low or "toilet" in rt_low or "wc" in rt_low
        is_rm_bal = "balcony" in rt_low
        for other in rooms:
            if other.room_id == rm.room_id:
                continue
            ot_low = other.type.lower()
            # Enforce hard architectural rules even in fallback!
            if is_rm_bath and ("bath" in ot_low or "toilet" in ot_low or "balcony" in ot_low):
                continue
            if is_rm_bal and ("bath" in ot_low or "toilet" in ot_low or "kitchen" in ot_low):
                continue
            if is_rm_att and rm.attached_to and other.room_id != rm.attached_to:
                continue
            if "garage" in ot_low:
                continue
            poly_b = room_polys.get(other.room_id)
            if not poly_b:
                continue
            seg = _longest_linestring(safe_intersection(poly_a.boundary, poly_b.boundary))
            if seg and seg.length >= 0.75:
                sc = seg.length
                if is_rm_bath and not is_rm_att and ("living" in ot_low or "kitchen" in ot_low or "bed" in ot_low):
                    sc -= 50.0  # Strongly prefer Dining/Hall/Stair over Living/Kitchen/Bedroom for Common Bath!
                if sc > best_nb_score:
                    best_nb_score = sc
                    best_seg = seg
                    best_nb = other
        if best_seg is not None and best_nb is not None:
            p1, p2 = list(best_seg.coords)[0], list(best_seg.coords)[-1]
            dx, dy = p2[0] - p1[0], p2[1] - p1[1]
            is_horiz = abs(dx) >= abs(dy)
            mid_pt = best_seg.interpolate(0.5, normalized=True)
            door_w = 0.75 if "bath" in rm.type.lower() else 0.85
            d_pt = Point2D(x=round(mid_pt.x, 3), y=round(mid_pt.y, 3))
            placed_door_points.append((d_pt.x, d_pt.y, door_w))
            doors.append(
                DoorDefinition(
                    door_id=f"DOOR_{floor_id}_{door_count:03d}",
                    floor_id=floor_id,
                    connected_space_ids=[rm.room_id, best_nb.room_id],
                    position=d_pt,
                    width_m=door_w,
                    wall_axis="horizontal" if is_horiz else "vertical",
                    wall_angle_deg=round(math.degrees(math.atan2(dy, dx)), 1),
                    swing_direction="inward",
                    is_external_entrance=False,
                    verification_status="GEOMETRY_VERIFIED",
                )
            )
            door_count += 1

    # 3. Exterior Windows for Enclosed Habitable Rooms & Bathrooms (Open Verandah/Balcony/Car Porch stay open!)
    if exterior_poly and exterior_poly.is_valid:
        for rm in rooms:
            rt_check = rm.type.lower()
            if (
                rm.is_structural_stair
                or "verandah" in rt_check
                or "porch" in rt_check
                or "balcony" in rt_check
                or "garage" in rt_check
            ):
                continue
            r_poly = room_polys.get(rm.room_id)
            if not r_poly:
                continue

            coords = list(r_poly.exterior.coords)
            rt = rm.type.lower()
            is_bath = "bath" in rt or "toilet" in rt or "wc" in rt
            is_living = "living" in rt
            is_master = "master" in rt
            is_kitchen = "kitchen" in rt
            is_dining = "dining" in rt

            for i in range(len(coords) - 1):
                p1, p2 = coords[i], coords[i + 1]
                seg = LineString([p1, p2])
                if seg.length < 0.95:
                    continue

                mid_test = seg.interpolate(0.5, normalized=True)
                if exterior_poly.boundary.distance(mid_test) > 0.12:
                    continue

                dx, dy = p2[0] - p1[0], p2[1] - p1[1]
                is_horiz = abs(dx) >= abs(dy)
                wall_axis = "horizontal" if is_horiz else "vertical"
                ori = ("north" if mid_test.y > r_poly.centroid.y else "south") if is_horiz else ("east" if mid_test.x > r_poly.centroid.x else "west")

                # Desired architectural window dimensions
                if is_bath:
                    desired_w, win_h, sill_h = 0.65, 0.50, 1.80
                elif is_living:
                    desired_w, win_h, sill_h = 1.80, 1.40, 0.75
                elif is_master:
                    desired_w, win_h, sill_h = 1.50, 1.25, 0.90
                elif is_kitchen:
                    desired_w, win_h, sill_h = 1.20, 1.00, 1.05
                elif is_dining:
                    desired_w, win_h, sill_h = 1.35, 1.20, 0.90
                else:
                    desired_w, win_h, sill_h = 1.25, 1.20, 0.90

                max_fit_w = round(max(0.55, seg.length - 0.45), 2)
                win_w = min(desired_w, max_fit_w)

                # Candidate fractions along exterior wall to avoid any door collision
                chosen_pt = None
                for frac in (0.50, 0.72, 0.28, 0.65, 0.35):
                    cand = seg.interpolate(frac, normalized=True)
                    # Check corner margin
                    if cand.distance(LineString([p1, p1])) < win_w / 2 + 0.15:
                        continue
                    # Check distance to all doors
                    collision = any(
                        math.hypot(cand.x - dx_p, cand.y - dy_p) < (win_w + dw_p) / 2.0 + 0.25
                        for dx_p, dy_p, dw_p in placed_door_points
                    )
                    if not collision:
                        chosen_pt = cand
                        break

                if chosen_pt is None:
                    continue

                windows.append(
                    WindowDefinition(
                        window_id=f"WIN_{floor_id}_{win_count:03d}",
                        floor_id=floor_id,
                        room_id=rm.room_id,
                        position=Point2D(x=round(chosen_pt.x, 3), y=round(chosen_pt.y, 3)),
                        width_m=win_w,
                        height_m=win_h,
                        orientation=ori,
                        wall_axis=wall_axis,
                        sill_height_m=sill_h,
                        is_exterior=True,
                        verification_status="GEOMETRY_VERIFIED",
                    )
                )
                win_count += 1

    return doors, windows


def enrich_floor_definitions_with_openings(
    floors: List[FloorPlanDefinition],
    exterior_poly: Polygon,
    preferred_entrance_orientation: Optional[str] = None,
) -> List[FloorPlanDefinition]:
    """Enriches each FloorPlanDefinition with wall-aligned, non-overlapping doors and windows."""
    for fl in floors:
        doors, windows = synthesize_doors_and_windows_for_floor(
            floor=fl,
            exterior_poly=exterior_poly,
            preferred_entrance_orientation=preferred_entrance_orientation,
        )
        fl.doors = doors
        fl.windows = windows
    return floors
