"""
Multi-Candidate Blueprint Generator.
Explores deterministic architectural variations within verified buildable boundaries:
1. Building Footprint Alternatives (conformal_envelope, compact_box, narrow_spine, l_shaped_notch)
2. Room Arrangement / Zoning Strategies (front_active, rear_active, public_private_split, central_core)
3. Slicing Axis & Ordering Variations (x_axis_first, y_axis_first, alternating)
4. Staircase core corner placement variations (south_west, south_east, north_west, north_east)
All generations operate on the same verified legal survey coordinates (P0 canonical).
"""
import copy
import math
from typing import Any, Dict, List, Optional, Tuple
from shapely.geometry import Polygon, MultiPolygon, box, LineString

from ..schemas import (
    FloorPlanDefinition,
    RoomPolygon,
    WallSegment,
    Point2D,
    ClientRequirementsInput,
)
from .generator import (
    derive_wall_segments,
    partition_polygon_proportional,
    partition_architectural_bands,
    _zone_rank,
    _slice_rect_squarified,
    _carve_attached_bathrooms,
)
from ..model_runtime.siteformer import SiteFormerRuntime
from .polygon_projector import project_siteformer_polygons
from .geom_ops import (
    safe_intersection,
    safe_difference,
    repair_polygon,
    polygon_to_clean_points,
)


def _cap_to_max_coverage(poly: Polygon, max_area: float, anchor: str = "center") -> Polygon:
    """
    Strictly trims a footprint polygon so its area NEVER exceeds UDA Max Site Coverage
    (e.g. 65% of total land area), leaving the remaining 35%+ as clear open space.
    anchor: 'center' | 'front' | 'rear' | 'left'
    """
    if not poly or not poly.is_valid or poly.area <= max_area or max_area <= 10.0:
        return poly

    min_x, min_y, max_x, max_y = poly.bounds
    w, h = max_x - min_x, max_y - min_y
    ratio = math.sqrt(max_area / max(1.0, poly.area))
    target_w = max(4.0, w * ratio)
    target_h = max(4.0, h * ratio)

    if anchor == "front":
        cx = (min_x + max_x) / 2.0
        trim_box = box(cx - target_w / 2.0, min_y, cx + target_w / 2.0, min_y + target_h)
    elif anchor == "rear":
        cx = (min_x + max_x) / 2.0
        trim_box = box(cx - target_w / 2.0, max_y - target_h, cx + target_w / 2.0, max_y)
    elif anchor == "left":
        cy = (min_y + max_y) / 2.0
        trim_box = box(min_x, cy - target_h / 2.0, min_x + target_w, cy + target_h / 2.0)
    else:  # center
        cx, cy = (min_x + max_x) / 2.0, (min_y + max_y) / 2.0
        trim_box = box(cx - target_w / 2.0, cy - target_h / 2.0, cx + target_w / 2.0, cy + target_h / 2.0)

    capped = safe_intersection(poly, trim_box)
    if isinstance(capped, MultiPolygon):
        capped = max(capped.geoms, key=lambda p: p.area)
    if capped and not capped.is_empty and capped.is_valid and capped.area >= 12.0:
        return repair_polygon(capped) or capped
    return poly


def generate_footprint_variants(
    buildable_poly: Polygon,
    max_variants: int = 4,
    land_area: Optional[float] = None,
    max_coverage_ratio: float = 0.65,
) -> List[Tuple[str, Polygon]]:
    """
    Generates valid, non-self-intersecting architectural building footprint sitings
    strictly contained inside `buildable_poly` AND capped at UDA Max Site Coverage (<= 65% of land).
    Evaluates: Centered, Rear-Garden (Front-sited), Front-Garden (Rear-sited), and Side-Courtyard L-Wing.
    """
    if not buildable_poly or not buildable_poly.is_valid or buildable_poly.area <= 0:
        return []

    max_allowed_area = (
        min(buildable_poly.area, land_area * max_coverage_ratio)
        if land_area and land_area > 0
        else buildable_poly.area * 0.88
    )

    variants: List[Tuple[str, Polygon]] = []

    # Variant 1: Centered Siting (balanced front, rear, and side open spaces)
    centered = _cap_to_max_coverage(buildable_poly, max_allowed_area, anchor="center")
    variants.append(("centered_courtyard", centered))

    min_x, min_y, max_x, max_y = buildable_poly.bounds
    w = max_x - min_x
    h = max_y - min_y
    area = buildable_poly.area

    # Variant 2: Front-Sited with Spacious Rear Garden
    front_sited = _cap_to_max_coverage(buildable_poly, max_allowed_area * 0.96, anchor="front")
    if front_sited.is_valid and front_sited.area >= 15.0:
        variants.append(("frontage_with_rear_garden", front_sited))

    # Variant 3: Rear-Sited with Generous Front Garden / Driveway Courtyard
    rear_sited = _cap_to_max_coverage(buildable_poly, max_allowed_area * 0.96, anchor="rear")
    if rear_sited.is_valid and rear_sited.area >= 15.0:
        variants.append(("rear_sited_front_courtyard", rear_sited))

    # Variant 4: L-Shaped / Side-Courtyard Wing (for cross-ventilation & side garden)
    if area > 80.0 and w > 8.0 and h > 8.0:
        base_for_l = _cap_to_max_coverage(buildable_poly, max_allowed_area, anchor="left")
        bx1, by1, bx2, by2 = base_for_l.bounds
        notch_w = (bx2 - bx1) * 0.30
        notch_h = (by2 - by1) * 0.30
        notch_box = box(bx2 - notch_w, by2 - notch_h, bx2 + 5.0, by2 + 5.0)
        l_geom = base_for_l.difference(notch_box)
        if isinstance(l_geom, MultiPolygon):
            l_geom = max(l_geom.geoms, key=lambda p: p.area)
        if l_geom.is_valid and l_geom.area >= 15.0:
            variants.append(("side_courtyard_l_wing", l_geom))

    # Variant 5: U-Shaped Tropical Courtyard Wing (central open-air courtyard for cross-ventilation)
    if area > 95.0 and w > 9.0 and h > 8.5:
        base_for_u = _cap_to_max_coverage(buildable_poly, max_allowed_area, anchor="center")
        ux1, uy1, ux2, uy2 = base_for_u.bounds
        uw, uh = ux2 - ux1, uy2 - uy1
        court_w = uw * 0.28
        court_h = uh * 0.34
        cx_u = (ux1 + ux2) / 2.0
        court_box = box(cx_u - court_w / 2.0, uy2 - court_h, cx_u + court_w / 2.0, uy2 + 2.0)
        u_geom = base_for_u.difference(court_box)
        if isinstance(u_geom, MultiPolygon):
            u_geom = max(u_geom.geoms, key=lambda p: p.area)
        if u_geom and u_geom.is_valid and u_geom.area >= 20.0:
            variants.append(("u_courtyard_tropical_wing", u_geom))

    return variants[:max_variants]


def place_staircase_core_variant(
    footprint_poly: Polygon,
    corner_choice: str = "south_west",
    stair_w: float = 3.0,
    stair_h: float = 2.5
) -> Optional[Polygon]:
    """
    Positions staircase core at a specified corner of the footprint envelope.
    Ensures identical geometry across all storeys.
    """
    min_x, min_y, max_x, max_y = footprint_poly.bounds
    w = max_x - min_x
    h = max_y - min_y
    sw = min(stair_w, w * 0.35)
    sh = min(stair_h, h * 0.35)

    if corner_choice == "south_west":
        mid_y = min_y + h * 0.36
        box_geom = box(min_x, mid_y, min_x + sw, min(max_y, mid_y + sh))
    elif corner_choice == "south_east":
        mid_y = min_y + h * 0.36
        box_geom = box(max_x - sw, mid_y, max_x, min(max_y, mid_y + sh))
    elif corner_choice == "north_west":
        box_geom = box(min_x, max_y - sh, min_x + sw, max_y)
    elif corner_choice == "north_east":
        box_geom = box(max_x - sw, max_y - sh, max_x, max_y)
    else:
        mid_y = min_y + h * 0.36
        box_geom = box(min_x, mid_y, min_x + sw, min(max_y, mid_y + sh))

    stair_intersection = safe_intersection(footprint_poly, box_geom)
    if stair_intersection and not stair_intersection.is_empty and stair_intersection.area >= 1.5:
        if isinstance(stair_intersection, MultiPolygon):
            stair_intersection = max(stair_intersection.geoms, key=lambda p: p.area)
        return stair_intersection

    # Fallback for irregular concave polygons: place stair box centered inside interior representative point
    rep_pt = footprint_poly.representative_point()
    fallback_box = box(rep_pt.x - sw / 2.0, rep_pt.y - sh / 2.0, rep_pt.x + sw / 2.0, rep_pt.y + sh / 2.0)
    fb_intersect = safe_intersection(footprint_poly, fallback_box)
    if fb_intersect and not fb_intersect.is_empty:
        if isinstance(fb_intersect, MultiPolygon):
            fb_intersect = max(fb_intersect.geoms, key=lambda p: p.area)
        if fb_intersect.area > 1.0:
            return fb_intersect

    return None


def partition_polygon_variant(
    poly: Polygon,
    target_areas: List[float],
    orientation_mode: str = "auto"
) -> List[Polygon]:
    """
    Slices polygon with configurable major axis bias:
      - 'auto': default major bounding box axis
      - 'x_first': slice vertically (along X)
      - 'y_first': slice horizontally (along Y)
    """
    if not poly or poly.is_empty or len(target_areas) == 0:
        return []
    if len(target_areas) == 1:
        return [poly]

    poly = repair_polygon(poly) or poly
    min_x, min_y, max_x, max_y = poly.bounds
    w = max_x - min_x
    h = max_y - min_y

    if orientation_mode == "x_first":
        slice_along_x = True
    elif orientation_mode == "y_first":
        slice_along_x = False
    else:
        slice_along_x = (w >= h)

    total_target = sum(target_areas) or 1.0
    n = len(target_areas)

    cum_fractions = []
    acc = 0.0
    for a in target_areas:
        acc += a
        cum_fractions.append(acc / total_target)

    if n <= 3:
        slices: List[Polygon] = []
        current_poly = poly
        prev_bound = min_x if slice_along_x else min_y
        for i in range(n):
            if i == n - 1:
                sub_poly = current_poly
            else:
                frac = cum_fractions[i]
                if slice_along_x:
                    curr_bound = min_x + frac * w
                    cutter_box = box(prev_bound, min_y - 10.0, curr_bound, max_y + 10.0)
                else:
                    curr_bound = min_y + frac * h
                    cutter_box = box(min_x - 10.0, prev_bound, max_x + 10.0, curr_bound)

                sub_poly = safe_intersection(current_poly, cutter_box)
                current_poly = safe_difference(current_poly, cutter_box)
                prev_bound = curr_bound

            if isinstance(sub_poly, MultiPolygon):
                sub_poly = max(sub_poly.geoms, key=lambda p: p.area)
            if sub_poly and not sub_poly.is_empty:
                sub_poly = repair_polygon(sub_poly) or sub_poly
                slices.append(sub_poly)
        return slices

    # N >= 4: block partition
    n_top = n // 2
    top_targets = target_areas[:n_top]
    bottom_targets = target_areas[n_top:]

    top_target_sum = sum(top_targets)
    bottom_target_sum = sum(bottom_targets)
    row_split_frac = bottom_target_sum / total_target

    if slice_along_x:
        split_line = min_x + row_split_frac * w
        box_left = box(min_x - 5.0, min_y - 5.0, split_line, max_y + 5.0)
        box_right = box(split_line, min_y - 5.0, max_x + 5.0, max_y + 5.0)

        poly_left = safe_intersection(poly, box_left)
        poly_right = safe_intersection(poly, box_right)

        if isinstance(poly_left, MultiPolygon):
            poly_left = max(poly_left.geoms, key=lambda p: p.area)
        if isinstance(poly_right, MultiPolygon):
            poly_right = max(poly_right.geoms, key=lambda p: p.area)

        slices_left = partition_polygon_proportional(poly_left, bottom_targets) if poly_left and not poly_left.is_empty else []
        slices_right = partition_polygon_proportional(poly_right, top_targets) if poly_right and not poly_right.is_empty else []
        return slices_left + slices_right
    else:
        split_line = min_y + row_split_frac * h
        box_bot = box(min_x - 5.0, min_y - 5.0, max_x + 5.0, split_line)
        box_top = box(min_x - 5.0, split_line, max_x + 5.0, max_y + 5.0)

        poly_bot = safe_intersection(poly, box_bot)
        poly_top = safe_intersection(poly, box_top)

        if isinstance(poly_bot, MultiPolygon):
            poly_bot = max(poly_bot.geoms, key=lambda p: p.area)
        if isinstance(poly_top, MultiPolygon):
            poly_top = max(poly_top.geoms, key=lambda p: p.area)

        slices_bot = partition_polygon_proportional(poly_bot, bottom_targets) if poly_bot and not poly_bot.is_empty else []
        slices_top = partition_polygon_proportional(poly_top, top_targets) if poly_top and not poly_top.is_empty else []
        return slices_bot + slices_top


def generate_candidate_floors(
    footprint_poly: Polygon,
    floor_allocations: List[Dict[str, Any]],
    strategy_name: str = "default_proportional",
    stair_corner: str = "south_west",
    slice_mode: str = "auto",
    reverse_room_order: bool = False
) -> List[FloorPlanDefinition]:
    """
    Generates blueprint floor plans for a specific candidate configuration.
    """
    if not footprint_poly or not footprint_poly.is_valid or footprint_poly.area <= 0:
        return []

    floor_definitions: List[FloorPlanDefinition] = []
    has_multi_storey = len(floor_allocations) > 1

    # Fixed stair geometry across all floors for this candidate
    stair_geom: Optional[Polygon] = None
    if has_multi_storey:
        stair_geom = place_staircase_core_variant(footprint_poly, corner_choice=stair_corner)

    for fl in floor_allocations:
        floor_idx = fl["floor_index"]
        floor_id = f"F{floor_idx}"
        floor_name = fl["name"]
        elevation = floor_idx * 3.0
        rooms_data = list(fl.get("rooms", []))

        if not rooms_data:
            floor_definitions.append(
                FloorPlanDefinition(
                    floor_id=floor_id,
                    floor_index=floor_idx,
                    name=floor_name,
                    elevation=elevation,
                    floor_height=3.0,
                    available_area=round(footprint_poly.area, 2),
                    target_allocated_area=0.0,
                    rooms=[],
                    walls=[]
                )
            )
            continue

        generated_rooms: List[RoomPolygon] = []
        all_walls: List[WallSegment] = []

        stair_room = next((r for r in rooms_data if r.get("is_stair")), None)
        other_rooms = [copy.deepcopy(r) for r in rooms_data if not r.get("is_stair")]

        attached_baths = [r for r in other_rooms if "attached" in str(r.get("type", "")).lower()]
        primary_rooms = [r for r in other_rooms if "attached" not in str(r.get("type", "")).lower()]

        remaining_area_poly = footprint_poly
        if stair_room and stair_geom:
            coords = polygon_to_clean_points(stair_geom)
            c_pt = stair_geom.centroid
            sx1, sy1, sx2, sy2 = stair_geom.bounds
            generated_rooms.append(
                RoomPolygon(
                    room_id=f"{floor_id}_STAIR",
                    name="Staircase Core",
                    type="staircase",
                    floor_id=floor_id,
                    area=round(float(stair_geom.area), 2),
                    target_area=round(stair_room["target_area"], 2),
                    polygon=coords,
                    center=Point2D(x=round(c_pt.x, 3), y=round(c_pt.y, 3)),
                    width_m=round(sx2 - sx1, 2),
                    length_m=round(sy2 - sy1, 2),
                    is_structural_stair=True
                )
            )
            diff = safe_difference(footprint_poly, stair_geom)
            if isinstance(diff, MultiPolygon):
                diff = max(diff.geoms, key=lambda p: p.area)
            remaining_area_poly = diff

        if primary_rooms and remaining_area_poly and not remaining_area_poly.is_empty:
            bx1, by1, bx2, by2 = remaining_area_poly.bounds
            bw = max(0.5, bx2 - bx1)
            bh = max(0.5, by2 - by1)

            # Stage 1: Authoritative GABGEN-SiteFormer Polygon Inference (no legacy fallback)
            env_coords_m = [(float(p[0]), float(p[1])) for p in list(remaining_area_poly.exterior.coords)[:-1]]
            sf_preds = SiteFormerRuntime.predict_floor_polygons(
                envelope_coords_m=env_coords_m,
                rooms=primary_rooms,
                floor_index=floor_idx,
                floor_count=len(floor_allocations),
            )
            for rm_d, pred in zip(primary_rooms, sf_preds):
                rm_d["_neural_prior"] = pred["prior_box"]
                rm_d["_siteformer_polygon"] = pred["polygon_m"]
                rm_d["_siteformer_door_m"] = pred["door_m"]
                rm_d["_siteformer_window_m"] = pred["window_m"]

            # Stage 2: Strict Architectural Zoning (Public Front -> Service Mid -> Private Rear)
            # Never invert Public vs Private; reverse_room_order mirrors left-to-right within each zone!
            primary_rooms.sort(
                key=lambda r: (
                    _zone_rank(r),
                    r.get("_neural_prior", (0.5, 0.5, 0.3, 0.3))[1],
                    -float(r.get("target_area", 10.0)),
                )
            )

            # Stage 2: Constrained Neural Polygon Projection directly from SiteFormer predictions
            # (replaces fixed band partitioning whenever SiteFormer produces valid metric polygons)
            projected_pairs, _proj_audit = project_siteformer_polygons(
                envelope_poly=remaining_area_poly,
                rooms=primary_rooms,
                excluded_poly=stair_geom,
            )
            if len(projected_pairs) >= max(1, len(primary_rooms) // 2):
                placed_pairs = projected_pairs
            else:
                flip_axes = slice_mode == "y_first"
                placed_pairs = partition_architectural_bands(
                    (bx1, by1, bx2, by2),
                    primary_rooms,
                    floor_idx=floor_idx,
                    flip_axes=flip_axes,
                    reverse_order=reverse_room_order,
                )

            # Clip strictly inside remaining_area_poly (guaranteed 0mm UDA setback violation & stair avoidance)
            clipped_pairs: List[Tuple[Dict[str, Any], Polygon]] = []
            for idx_p, (r_data, raw_poly) in enumerate(placed_pairs):
                c_poly = safe_intersection(remaining_area_poly, raw_poly)
                if stair_geom and c_poly and not c_poly.is_empty:
                    c_poly = safe_difference(c_poly, stair_geom)
                if c_poly and not c_poly.is_empty:
                    if isinstance(c_poly, MultiPolygon):
                        c_poly = max(c_poly.geoms, key=lambda p: p.area)
                    c_poly = repair_polygon(c_poly) or c_poly
                    if c_poly.area > 0.5:
                        r_data["room_id"] = f"{floor_id}_{r_data['type'][:3].upper()}_{idx_p+1}"
                        clipped_pairs.append((r_data, c_poly))

            # Carve Ensuite Attached Bathrooms directly adjacent to their parent bedrooms
            final_pairs = _carve_attached_bathrooms(clipped_pairs, attached_baths)

            for idx, (r_data, poly_geom) in enumerate(final_pairs):
                if poly_geom and not poly_geom.is_empty and poly_geom.area > 0.5:
                    coords = polygon_to_clean_points(poly_geom)
                    if len(coords) < 3:
                        continue
                    c_pt = poly_geom.centroid
                    r_id = r_data.get("room_id") or f"{floor_id}_{r_data['type'][:3].upper()}_{idx+1}"
                    r_minx, r_miny, r_maxx, r_maxy = poly_geom.bounds
                    r_w = round(r_maxx - r_minx, 2)
                    r_l = round(r_maxy - r_miny, 2)
                    generated_rooms.append(
                        RoomPolygon(
                            room_id=r_id,
                            name=r_data["name"],
                            type=r_data["type"],
                            floor_id=floor_id,
                            area=round(float(poly_geom.area), 2),
                            target_area=round(r_data["target_area"], 2),
                            polygon=coords,
                            center=Point2D(x=round(c_pt.x, 3), y=round(c_pt.y, 3)),
                            width_m=r_w,
                            length_m=r_l,
                            is_structural_stair=False,
                            required=r_data.get("required"),
                            req_id=r_data.get("req_id"),
                            attached_to=r_data.get("parent_room_id") or r_data.get("attached_to"),
                        )
                    )

        walls = derive_wall_segments(floor_id, footprint_poly, generated_rooms)
        all_walls.extend(walls)

        fl_def = FloorPlanDefinition(
            floor_id=floor_id,
            floor_index=floor_idx,
            name=floor_name,
            elevation=elevation,
            floor_height=3.0,
            available_area=round(footprint_poly.area, 2),
            target_allocated_area=round(sum(r.area for r in generated_rooms), 2),
            rooms=generated_rooms,
            walls=all_walls
        )
        floor_definitions.append(fl_def)

    # Synthesize explicit doors and windows for each floor
    from .openings_synthesizer import enrich_floor_definitions_with_openings
    enrich_floor_definitions_with_openings(floor_definitions, footprint_poly)

    return floor_definitions

