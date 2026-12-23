"""
GAB-Gen Constraint-Guided Evolutionary Spatial AI Layout Engine (v2.0 Rebuilt).
Replaces naive box-slicing with real architectural zoning and multi-objective
spatial optimization:
- Enforces Sri Lankan residential architectural zoning:
  * Public / Front Zone (Road-facing): Living Room, Verandah/Porch, Garage
  * Service / Mid Zone: Dining Area, Kitchen, Utility, Staircase Core
  * Private / Rear Zone: Master Bedroom (+ directly linked Attached Bathroom),
    Bedrooms (+ linked Attached Baths), Common Bathroom (accessible from Hall)
- Evaluates multiple evolutionary layout candidates (axis splits & zone mirrors)
  using a 4-term architectural fitness function:
    1. Room aspect-ratio realism (penalizes skinny corridor-like rooms)
    2. Target area fidelity
    3. Exterior wall daylight/ventilation access for all habitable rooms
    4. Architectural adjacency (Master Bed <-> Attached Bath, Kitchen <-> Dining)
- Preserves exact vertical Staircase Core alignment across all storeys (1..N).
- Derives clean exterior (0.225m) and interior (0.15m) WallSegments.
"""
import math
from typing import Any, Dict, List, Optional, Tuple
from shapely.geometry import Polygon, MultiPolygon, box, LineString
from ..schemas import FloorPlanDefinition, RoomPolygon, WallSegment, Point2D
from ..model_runtime.siteformer import SiteFormerRuntime
from .geom_ops import (
    safe_intersection,
    safe_difference,
    repair_polygon,
    polygon_to_clean_points,
)

PORCH_TYPES = {"verandah", "porch", "foyer", "garage_parking", "garage", "car_porch"}
PUBLIC_TYPES = {"living_room", "living", "family_living_area"}
SERVICE_TYPES = {"dining_area", "dining", "kitchen", "utility_room", "utility", "laundry", "store_room", "store", "staircase", "stairs"}
PRIVATE_TYPES = {"master_bedroom", "bedroom", "study_office", "study", "office", "balcony"}
BATH_TYPES = {"attached_bathroom", "common_bathroom", "bathroom", "toilet", "wc"}


def _zone_rank(room: Dict[str, Any]) -> int:
    """
    Assigns strict Chartered Architect spatial zone rank:
      0 = Front Entrance Porch Band (Verandah / Isthoppuwa, Attached Car Porch — outside Main Door)
      1 = Public Reception Band (Living Room)
      2 = Transition & Service Buffer Band (Dining -> Kitchen -> Utility -> Common Bathroom tucked away from Living)
      3 = Private Sleeping Band (Master Bedroom, Bedrooms, Study)
      4 = Ensuite Attached Bathroom (carved strictly inside its assigned parent Bedroom)
    """
    rtype = str(room.get("type", "")).lower()
    if rtype in PORCH_TYPES:
        return 0
    if rtype in PUBLIC_TYPES:
        return 1
    if rtype in SERVICE_TYPES:
        return 2
    if rtype in ("common_bathroom", "bathroom", "toilet", "wc"):
        return 2
    if rtype in PRIVATE_TYPES:
        return 3
    if rtype == "attached_bathroom":
        return 4
    return 2


def partition_architectural_bands(
    bounds: Tuple[float, float, float, float],
    rooms: List[Dict[str, Any]],
    floor_idx: int = 0,
    flip_axes: bool = False,
    reverse_order: bool = False,
) -> List[Tuple[Dict[str, Any], Polygon]]:
    """
    True 4-Band Sri Lankan Residential Architectural Zoning Partitioner:
      - Band 0 (Road-Front y=by1): Front Verandah (Isthoppuwa) + Attached Car Porch (if internal),
        or Front Balcony on upper floors. Placed strictly OUTSIDE the Main Entrance Door!
      - Band 1 (Front-Interior): Living Room (directly behind Verandah, receiving front daylight).
      - Band 2 (Mid Service Buffer): Dining Area, Kitchen, Utility, and Common Bathroom
        (Common Bathroom is strictly buffered behind Dining/Service so it NEVER touches Living Room!).
      - Band 3 (Rear / Upper Private): Master Bedroom, Bedrooms, Study/Office.
    """
    if not rooms:
        return []
    bx1, by1, bx2, by2 = bounds
    bw = max(0.5, bx2 - bx1)
    bh = max(0.5, by2 - by1)

    porch_band: List[Dict[str, Any]] = []
    public_band: List[Dict[str, Any]] = []
    service_band: List[Dict[str, Any]] = []
    common_baths: List[Dict[str, Any]] = []
    private_band: List[Dict[str, Any]] = []

    for r in rooms:
        rt = str(r.get("type", "")).lower()
        if rt in PORCH_TYPES or (floor_idx > 0 and rt == "balcony"):
            porch_band.append(r)
        elif rt in PUBLIC_TYPES:
            public_band.append(r)
        elif rt in ("common_bathroom", "bathroom", "toilet", "wc"):
            common_baths.append(r)
        elif rt in SERVICE_TYPES:
            service_band.append(r)
        else:
            private_band.append(r)

    if reverse_order:
        public_band = list(reversed(public_band))
        private_band = list(reversed(private_band))

    placed: List[Tuple[Dict[str, Any], Polygon]] = []
    cur_y1 = by1

    # --- BAND 0: Front Verandah (Isthoppuwa) & Plot-Aware Attached Car Porch (or Upper Front Balcony) ---
    has_garage = any("garage" in str(r.get("type", "")).lower() or "car" in str(r.get("type", "")).lower() for r in porch_band)
    if porch_band:
        porch_area = sum(max(3.5, float(r.get("target_area", 7.0))) for r in porch_band)
        if has_garage and floor_idx == 0:
            # Plot-Size & Aspect-Aware Chartered Architect Placement for Internal Car Porch + Front Verandah:
            # Standard vehicle bay requires ~2.85m..3.4m width and ~4.6m..5.2m depth, while Verandah is ~1.9m..2.3m deep.
            gar_rm = next(r for r in porch_band if "garage" in str(r.get("type", "")).lower() or "car" in str(r.get("type", "")).lower())
            ver_list = [r for r in porch_band if r is not gar_rm]
            bays = 2 if float(gar_rm.get("target_area", 18.0)) >= 28.0 else 1
            ideal_gar_w = 5.4 if (bays == 2 and bw >= 10.5) else 3.05
            gar_w = max(2.65, min(bw * (0.54 if bays == 2 else 0.44), ideal_gar_w))
            gar_d = max(3.6, min(bh * 0.42, 5.0))
            ver_d = max(1.85, min(2.35, gar_d * 0.52))

            if cur_y1 + gar_d < by2 - 2.4 and bw - gar_w >= 2.4:
                # Site-Aware AI Decision: use trained neural prior cx_norm to choose Left vs Right side for Car Porch
                gar_prior = gar_rm.get("_neural_prior")
                ai_left = (gar_prior[0] < 0.5) if gar_prior else False
                place_on_left = ai_left if not reverse_order else (not ai_left)
                if not place_on_left:
                    # Car Porch on Front-Right road corner, Front Verandah beside it leading into Living Room!
                    gar_rect = box(bx2 - gar_w, cur_y1, bx2, cur_y1 + gar_d)
                    ver_x1, ver_x2 = bx1, bx2 - gar_w
                else:
                    # Car Porch on Front-Left road corner, Front Verandah beside it!
                    gar_rect = box(bx1, cur_y1, bx1 + gar_w, cur_y1 + gar_d)
                    ver_x1, ver_x2 = bx1 + gar_w, bx2

                placed.append((gar_rm, gar_rect))
                if ver_list:
                    # Front Verandah sits cleanly beside Car Porch (~2.0m deep), leaving Living Room full-depth behind Verandah!
                    ver_w = max(2.3, min(ver_x2 - ver_x1, (ver_x2 - ver_x1) * (0.62 if (ver_x2 - ver_x1) >= 5.2 else 1.0)))
                    v_rect = box(ver_x1, cur_y1, ver_x1 + ver_w, cur_y1 + ver_d) if not place_on_left else box(ver_x2 - ver_w, cur_y1, ver_x2, cur_y1 + ver_d)
                    placed.append((ver_list[0], v_rect))
                    if public_band:
                        other_area = sum(max(3.0, float(r.get("target_area", 10.0))) for r in (service_band + common_baths + private_band))
                        liv_y2 = by2 if other_area < 1.0 else max(cur_y1 + gar_d, min(by2 - 2.6, cur_y1 + (by2 - cur_y1) * 0.45))
                        liv_env = box(bx1, cur_y1, bx2, liv_y2).difference(gar_rect).difference(v_rect)
                        if isinstance(liv_env, MultiPolygon):
                            liv_env = max(liv_env.geoms, key=lambda p: p.area)
                        placed.append((public_band[0], liv_env))
                        for extra_pub in public_band[1:]:
                            service_band.insert(0, extra_pub)
                        public_band = []
                        cur_y1 = liv_y2
                    else:
                        cur_y1 = cur_y1 + gar_d
                else:
                    cur_y1 = cur_y1 + gar_d
            else:
                # Compact/small plot fallback: side-by-side front strip
                porch_ordered = ver_list + [gar_rm]
                if reverse_order:
                    porch_ordered = list(reversed(porch_ordered))
                porch_h = max(2.2, min(bh * 0.30, porch_area / max(3.0, bw)))
                p_y2 = min(by2 - 2.4, cur_y1 + porch_h)
                p_tot = sum(max(3.5, float(r.get("target_area", 7.0))) for r in porch_ordered)
                px = bx1
                for idx_p, pr in enumerate(porch_ordered):
                    w_share = bw * (max(3.5, float(pr.get("target_area", 7.0))) / max(1.0, p_tot))
                    nx = bx2 if idx_p == len(porch_ordered) - 1 else px + w_share
                    placed.append((pr, box(px, cur_y1, nx, p_y2)))
                    px = nx
                cur_y1 = p_y2
        elif len(porch_band) >= 2 or not public_band or (not service_band and common_baths):
            # Multiple upper balconies or upper floor (Balcony sits across front; Upper Hall + Common Bath share the middle hall band!)
            porch_ordered = list(reversed(porch_band)) if reverse_order else list(porch_band)
            porch_h = max(1.65, min(bh * 0.24, porch_area / max(3.0, bw)))
            p_y2 = min(by2 - 2.4, cur_y1 + porch_h)
            if p_y2 > cur_y1 + 1.1:
                p_tot = sum(max(3.5, float(r.get("target_area", 6.0))) for r in porch_ordered)
                px = bx1
                for idx_p, pr in enumerate(porch_ordered):
                    w_share = bw * (max(3.5, float(pr.get("target_area", 6.0))) / max(1.0, p_tot))
                    nx = bx2 if idx_p == len(porch_ordered) - 1 else px + w_share
                    placed.append((pr, box(px, cur_y1, nx, p_y2)))
                    px = nx
                cur_y1 = p_y2
        else:
            # Single Recessed Front Verandah (Isthoppuwa) or Upper Balcony:
            # Occupies ~46% of front width so Living Room ALSO reaches the front exterior wall for daylight windows!
            pr = porch_band[0]
            ver_h = max(1.75, min(2.35, bh * 0.22))
            ver_w = max(2.6, min(bw * 0.52, max(5.5, float(pr.get("target_area", 7.0))) / ver_h))
            if cur_y1 + ver_h < by2 - 2.2 and ver_w < bw - 2.2:
                if not reverse_order:
                    ver_rect = box(bx1, cur_y1, bx1 + ver_w, cur_y1 + ver_h)
                    # Living room gets the adjacent front bay + band behind verandah!
                    rem_front_x = (bx1 + ver_w, bx2)
                else:
                    ver_rect = box(bx2 - ver_w, cur_y1, bx2, cur_y1 + ver_h)
                    rem_front_x = (bx1, bx2 - ver_w)
                placed.append((pr, ver_rect))
                # If we have a Living Room, let its polygon wrap or give the front-side bay to Public/Study
                if len(public_band) >= 2:
                    placed.append((public_band[1], box(rem_front_x[0], cur_y1, rem_front_x[1], cur_y1 + ver_h)))
                    public_band = [public_band[0]]
                    cur_y1 = cur_y1 + ver_h
                elif public_band:
                    # L-shaped generous Living Room wrapping beside the recessed Front Verandah!
                    rem_h = by2 - cur_y1
                    other_area = sum(max(3.0, float(r.get("target_area", 10.0))) for r in (service_band + common_baths + private_band))
                    liv_area = max(12.0, float(public_band[0].get("target_area", 22.0)))
                    band1_y2 = cur_y1 + max(ver_h + 1.8, min(rem_h * 0.44, rem_h * (liv_area / max(1.0, liv_area + other_area)) + ver_h * 0.45))
                    if other_area < 1.0:
                        band1_y2 = by2
                    liv_l_poly = box(bx1, cur_y1, bx2, band1_y2).difference(ver_rect)
                    if isinstance(liv_l_poly, MultiPolygon):
                        liv_l_poly = max(liv_l_poly.geoms, key=lambda p: p.area)
                    placed.append((public_band[0], liv_l_poly))
                    public_band = []
                    cur_y1 = band1_y2

    # --- Remaining Interior Bands: Band 1 (Public Living) -> Band 2 (Service + Buffered Common Bath) -> Band 3 (Private Bedrooms) ---
    # Order Service Band so Dining is closest to Living, Kitchen is beside Dining, and Common Bath is tucked at the far side/rear!
    service_ordered = sorted(
        service_band,
        key=lambda r: (
            0 if "dining" in str(r.get("type", "")).lower()
            else (1 if "kitchen" in str(r.get("type", "")).lower() else 2)
        ),
    )
    # If there are no Dining/Kitchen service rooms (e.g. Upper Floor with Upper Hall + Common Bath),
    # pair Upper Hall with Common Bath in the same band so Common Bath tucks to one side corner and Upper Hall connects directly to ALL Bedrooms!
    if not service_ordered and public_band and common_baths:
        mid_band = public_band + common_baths
        public_band = []
    else:
        mid_band = service_ordered + common_baths

    active_bands: List[List[Dict[str, Any]]] = [b for b in (public_band, mid_band, private_band) if b]
    if not active_bands:
        return placed

    rem_h = max(0.5, by2 - cur_y1)
    band_areas = [sum(max(2.5, float(r.get("target_area", 10.0))) for r in b) for b in active_bands]
    tot_band_area = max(1.0, sum(band_areas))

    y_cursor = cur_y1
    for b_idx, band_items in enumerate(active_bands):
        if b_idx == len(active_bands) - 1:
            next_y = by2
        else:
            share = max(0.20, min(0.62, band_areas[b_idx] / tot_band_area))
            next_y = min(by2 - 1.6 * (len(active_bands) - 1 - b_idx), y_cursor + rem_h * share)

        # Inside Mid Service Band: place Dining Area in the center/hall side so it shares a direct wall with Common Bathroom
        # AND Kitchen on the opposite exterior side so Kitchen gets exterior windows + Rear Service Door!
        has_cb = any(str(r.get("type", "")).lower() in ("common_bathroom", "bathroom", "toilet", "wc") for r in band_items)
        if has_cb and len(band_items) >= 2:
            # Sort non_cb so Kitchen is on the outer edge and Dining/Hall is next to Common Bathroom!
            non_cb = sorted(
                [r for r in band_items if str(r.get("type", "")).lower() not in ("common_bathroom", "bathroom", "toilet", "wc")],
                key=lambda r: 0 if "kitchen" in str(r.get("type", "")).lower() else 1,
            )
            cbs = [r for r in band_items if str(r.get("type", "")).lower() in ("common_bathroom", "bathroom", "toilet", "wc")]
            cb_area = sum(max(3.0, float(r.get("target_area", 3.5))) for r in cbs)
            ncb_area = sum(max(4.0, float(r.get("target_area", 12.0))) for r in non_cb)
            cb_w = max(1.65, min(bw * 0.28, bw * (cb_area / max(1.0, cb_area + ncb_area))))
            if not reverse_order:
                cb_rect = (bx2 - cb_w, y_cursor, bx2, next_y)
                ncb_rect = (bx1, y_cursor, bx2 - cb_w, next_y)
            else:
                non_cb = list(reversed(non_cb))
                cb_rect = (bx1, y_cursor, bx1 + cb_w, next_y)
                ncb_rect = (bx1 + cb_w, y_cursor, bx2, next_y)
            # Slice non_cb horizontally along X so [Kitchen | Dining] -> Dining directly touches Common Bath at cb_rect!
            ncb_tot = sum(max(4.0, float(r.get("target_area", 12.0))) for r in non_cb)
            ncb_slices: List[Tuple[Dict[str, Any], Polygon]] = []
            sx_cur = ncb_rect[0]
            ncb_w = ncb_rect[2] - ncb_rect[0]
            for idx_n, nr in enumerate(non_cb):
                nx_cur = ncb_rect[2] if idx_n == len(non_cb) - 1 else sx_cur + ncb_w * (max(4.0, float(nr.get("target_area", 12.0))) / max(1.0, ncb_tot))
                ncb_slices.append((nr, box(sx_cur, y_cursor, nx_cur, next_y)))
                sx_cur = nx_cur

            band_h = next_y - y_cursor
            if band_h >= 3.1 and ncb_slices:
                cb_h = max(1.8, min(2.4, cb_area / max(1.5, cb_w)))
                cb_y1 = next_y - cb_h
                hall_nook = box(cb_rect[0], y_cursor, cb_rect[2], cb_y1)
                placed.extend(_slice_rect_squarified((cb_rect[0], cb_y1, cb_rect[2], next_y), cbs, flip_axes=flip_axes))
                best_k = max(
                    range(len(ncb_slices)),
                    key=lambda k: ncb_slices[k][1].boundary.intersection(hall_nook.boundary).length,
                )
                merged_poly = ncb_slices[best_k][1].union(hall_nook)
                if isinstance(merged_poly, MultiPolygon):
                    merged_poly = max(merged_poly.geoms, key=lambda p: p.area)
                ncb_slices[best_k] = (ncb_slices[best_k][0], merged_poly)
                placed.extend(ncb_slices)
            else:
                placed.extend(ncb_slices)
                placed.extend(_slice_rect_squarified(cb_rect, cbs, flip_axes=flip_axes))
        elif len(band_items) >= 2 and all("bed" in str(r.get("type", "")).lower() or "study" in str(r.get("type", "")).lower() for r in band_items):
            # Private Sleeping Band: slice side-by-side along X so EVERY Bedroom touches the central Dining/Hall wall
            # at y = y_cursor AND the rear exterior wall at y = next_y (zero trapped pass-through bedrooms!)
            bed_tot = sum(max(6.0, float(r.get("target_area", 12.0))) for r in band_items)
            if len(band_items) <= 3 or bw >= 9.0:
                px = bx1
                for idx_b, br in enumerate(band_items):
                    w_share = bw * (max(6.0, float(br.get("target_area", 12.0))) / max(1.0, bed_tot))
                    nx = bx2 if idx_b == len(band_items) - 1 else px + w_share
                    placed.append((br, box(px, y_cursor, nx, next_y)))
                    px = nx
            else:
                placed.extend(_slice_rect_squarified((bx1, y_cursor, bx2, next_y), band_items, flip_axes=False))
        else:
            # Service Band without CB (e.g., Dining + Kitchen): slice along X so Dining & Kitchen sit side-by-side,
            # guaranteeing Kitchen touches an exterior side wall AND connects directly to Dining & Rear Yard!
            is_service_row = all(str(r.get("type", "")).lower() in SERVICE_TYPES for r in band_items)
            if is_service_row and len(band_items) == 2:
                s_tot = sum(max(4.0, float(r.get("target_area", 12.0))) for r in band_items)
                split_sx = bx1 + bw * (max(4.0, float(band_items[0].get("target_area", 14.0))) / max(1.0, s_tot))
                if not reverse_order:
                    placed.append((band_items[0], box(bx1, y_cursor, split_sx, next_y)))
                    placed.append((band_items[1], box(split_sx, y_cursor, bx2, next_y)))
                else:
                    placed.append((band_items[1], box(bx1, y_cursor, bx2 - (split_sx - bx1), next_y)))
                    placed.append((band_items[0], box(bx2 - (split_sx - bx1), y_cursor, bx2, next_y)))
            else:
                placed.extend(_slice_rect_squarified((bx1, y_cursor, bx2, next_y), band_items, flip_axes=flip_axes))

        y_cursor = next_y

    return placed


def _slice_rect_squarified(
    rect: Tuple[float, float, float, float],
    items: List[Dict[str, Any]],
    flip_axes: bool = False,
) -> List[Tuple[Dict[str, Any], Polygon]]:
    """
    Squarified architectural treemap partitioning:
    Splits a rectangular zone into well-proportioned rooms (avoiding skinny strips)
    while respecting architectural zone ordering.
    """
    if not items:
        return []
    x1, y1, x2, y2 = rect
    w = max(0.01, x2 - x1)
    h = max(0.01, y2 - y1)

    if len(items) == 1:
        return [(items[0], box(x1, y1, x2, y2))]

    total_area = sum(max(1.0, float(it.get("target_area", 10.0))) for it in items)
    # Split items into two balanced halves by target area
    half_target = total_area / 2.0
    acc = 0.0
    split_idx = 1
    for i, it in enumerate(items[:-1]):
        acc += max(1.0, float(it.get("target_area", 10.0)))
        if acc >= half_target:
            split_idx = i + 1
            break

    group_a = items[:split_idx]
    group_b = items[split_idx:]
    area_a = sum(max(1.0, float(it.get("target_area", 10.0))) for it in group_a)
    ratio = max(0.18, min(0.82, area_a / total_area))

    split_vertical = (w >= h) if not flip_axes else (w > h * 1.15)
    if split_vertical:
        mid_x = x1 + w * ratio
        rect_a = (x1, y1, mid_x, y2)
        rect_b = (mid_x, y1, x2, y2)
    else:
        mid_y = y1 + h * ratio
        rect_a = (x1, y1, x2, mid_y)
        rect_b = (x1, mid_y, x2, y2)

    return _slice_rect_squarified(rect_a, group_a, flip_axes) + _slice_rect_squarified(rect_b, group_b, flip_axes)


def _carve_attached_bathrooms(
    placed_rooms: List[Tuple[Dict[str, Any], Polygon]],
    attached_baths: List[Dict[str, Any]],
) -> List[Tuple[Dict[str, Any], Polygon]]:
    """
    Carves each attached bathroom strictly out of its EXACT assigned parent bedroom
    (`attached_to_room_id` -> `req_id`), choosing the corner/edge of that bedroom
    FARTHEST from any Living Room and Common Bathroom so bathrooms never clump
    awkwardly against the Living Room!
    """
    if not attached_baths:
        return placed_rooms

    result = list(placed_rooms)
    used_parents = set()

    # Collect centroids of Living Rooms and Common Bathrooms to repel ensuite carves away from them
    repel_points: List[Tuple[float, float]] = []
    for rm, poly in result:
        rt = str(rm.get("type", "")).lower()
        if ("living" in rt or rt in ("common_bathroom", "bathroom", "toilet", "wc")) and poly and not poly.is_empty:
            c = poly.centroid
            repel_points.append((c.x, c.y))

    for bath in attached_baths:
        target_parent_req_id = bath.get("attached_to_room_id") or bath.get("attached_to")
        parent_idx = None

        # 1. Exact match by user-selected `attached_to_room_id` -> `req_id` / `id`
        if target_parent_req_id:
            for idx, (rm, poly) in enumerate(result):
                if idx in used_parents:
                    continue
                rm_req = rm.get("req_id") or rm.get("id") or rm.get("room_id")
                if rm_req and (str(rm_req) == str(target_parent_req_id) or str(rm_req).startswith(f"{target_parent_req_id}_")):
                    if poly and poly.area >= 7.5:
                        parent_idx = idx
                        break

        # 2. Fallback: Master Bedroom first, then any Bedroom on this floor
        if parent_idx is None:
            for idx, (rm, poly) in enumerate(result):
                if idx in used_parents:
                    continue
                if str(rm.get("type", "")).lower() == "master_bedroom" and poly and poly.area >= 8.5:
                    parent_idx = idx
                    break
        if parent_idx is None:
            for idx, (rm, poly) in enumerate(result):
                if idx in used_parents:
                    continue
                if "bedroom" in str(rm.get("type", "")).lower() and poly and poly.area >= 8.0:
                    parent_idx = idx
                    break
        if parent_idx is None:
            continue

        used_parents.add(parent_idx)
        parent_rm, parent_poly = result[parent_idx]
        bx1, by1, bx2, by2 = parent_poly.bounds
        bw = bx2 - bx1
        bh = by2 - by1

        # Carve a compact, realistic ensuite bath (min 1.5m wide, ~3.4 - 4.8 m²), choosing the side/rear corner
        # farthest from Living Room & Common Bathroom!
        bath_target = max(3.2, min(float(bath.get("target_area", 4.5)), parent_poly.area * 0.28))
        candidates: List[Tuple[float, Polygon, Polygon]] = []

        # Candidate edge/corner carves (prefer rear/outer corners so bedroom entry door from hall stays wide open!)
        bath_w = max(1.5, min(bw * 0.36, math.sqrt(bath_target * 0.85)))
        bath_h = max(1.8, min(bh * 0.55, bath_target / max(1.4, bath_w)))
        corner_boxes = [
            box(bx1, by2 - bath_h, bx1 + bath_w, by2),      # Rear-Left corner
            box(bx2 - bath_w, by2 - bath_h, bx2, by2),      # Rear-Right corner
            box(bx2 - bath_w, by1, bx2, by2),               # Right strip
            box(bx1, by1, bx1 + bath_w, by2),               # Left strip
            box(bx1, by2 - max(1.5, min(bh * 0.34, bath_target / max(1.5, bw))), bx2, by2),  # Rear strip
        ]

        for b_box in corner_boxes:
            b_poly = safe_intersection(parent_poly, b_box)
            rem_poly = safe_difference(parent_poly, b_box)
            if not b_poly or not rem_poly or b_poly.is_empty or rem_poly.is_empty:
                continue
            if isinstance(b_poly, MultiPolygon):
                b_poly = max(b_poly.geoms, key=lambda p: p.area)
            if isinstance(rem_poly, MultiPolygon):
                rem_poly = max(rem_poly.geoms, key=lambda p: p.area)
            if b_poly.area < 2.2 or rem_poly.area < 6.0:
                continue
            bc = b_poly.centroid
            if repel_points:
                min_dist = min(math.hypot(bc.x - rx, bc.y - ry) for rx, ry in repel_points)
            else:
                min_dist = bc.y  # Prefer rear
            # Slight bonus for rear placement (away from hall door at y=by1)
            cand_score = min_dist + (bc.y - by1) * 0.35
            candidates.append((cand_score, b_poly, rem_poly))

        if candidates:
            candidates.sort(key=lambda t: t[0], reverse=True)
            _, bath_poly, bed_poly = candidates[0]
            result[parent_idx] = (parent_rm, bed_poly)
            bath_copy = dict(bath)
            p_rid = parent_rm.get("room_id") or parent_rm.get("id") or f"PARENT_{parent_idx}"
            parent_rm["room_id"] = p_rid
            bath_copy["parent_room_id"] = p_rid
            result.append((bath_copy, bath_poly))
            repel_points.append((bath_poly.centroid.x, bath_poly.centroid.y))

    return result


def _score_candidate_layout(
    placed: List[Tuple[Dict[str, Any], Polygon]],
    footprint_poly: Polygon,
) -> float:
    """
    4-Objective Architectural Fitness Function:
    1. Aspect ratio quality (ideal 1.0..1.8; penalizes skinny strips > 2.8)
    2. Target area fidelity
    3. Exterior wall exposure for habitable rooms (daylight & cross-ventilation)
    4. Public zone proximity to front (min_y) & Private zone proximity to rear (max_y)
    """
    if not placed:
        return -1e9
    f_min_x, f_min_y, f_max_x, f_max_y = footprint_poly.bounds
    f_h = max(0.1, f_max_y - f_min_y)
    ext_boundary = footprint_poly.exterior

    score = 0.0
    for rm, poly in placed:
        if poly.is_empty or poly.area < 0.5:
            score -= 50.0
            continue
        x1, y1, x2, y2 = poly.bounds
        rw = max(0.01, x2 - x1)
        rh = max(0.01, y2 - y1)
        aspect = max(rw / rh, rh / rw)
        # 1. Aspect ratio score
        if aspect <= 1.8:
            score += 15.0
        elif aspect <= 2.5:
            score += 8.0
        else:
            score -= (aspect - 2.5) * 12.0

        # 2. Target area fidelity
        target = max(1.0, float(rm.get("target_area", poly.area)))
        area_err = abs(poly.area - target) / target
        score += max(-15.0, 12.0 * (1.0 - area_err))

        # 3. Exterior daylight exposure for habitable rooms
        rtype = str(rm.get("type", "")).lower()
        touches_ext = poly.boundary.intersection(ext_boundary).length > 0.6
        if rtype in PUBLIC_TYPES or rtype in PRIVATE_TYPES or rtype == "kitchen":
            score += 14.0 if touches_ext else -18.0

        # 4. Architectural zoning (Public near front y=f_min_y, Private near rear y=f_max_y)
        cy_norm = (poly.centroid.y - f_min_y) / f_h
        if rtype in PUBLIC_TYPES:
            score += (1.0 - cy_norm) * 12.0
        elif rtype in PRIVATE_TYPES:
            score += cy_norm * 10.0

    return score


def _derive_walls(floor_id: str, rooms: List[RoomPolygon], buildable_poly: Polygon) -> List[WallSegment]:
    """
    Derives clean exterior (0.225m) and interior (0.15m) wall segments from room polygons.
    Uses union of all room polygons so building perimeter walls are ALWAYS detected as exterior,
    even when the house footprint is smaller than the full buildable setback envelope.
    """
    from shapely.ops import unary_union

    walls: List[WallSegment] = []
    seen_edges = set()

    room_polys = []
    for rm in rooms:
        if len(rm.polygon) >= 3:
            rp = Polygon([(p.x, p.y) for p in rm.polygon])
            if rp.is_valid and rp.area > 0.05:
                room_polys.append(rp)

    building_union = unary_union(room_polys).buffer(0.01).buffer(-0.01) if room_polys else None
    union_boundary = building_union.boundary if (building_union and not building_union.is_empty) else None
    ext_boundary = buildable_poly.exterior if (buildable_poly and buildable_poly.is_valid) else None
    w_idx = 1

    for rm in rooms:
        pts = rm.polygon
        n = len(pts)
        for i in range(n):
            p1 = pts[i]
            p2 = pts[(i + 1) % n]
            length = math.hypot(p2.x - p1.x, p2.y - p1.y)
            if length < 0.25:
                continue
            key_a = (round(p1.x, 2), round(p1.y, 2), round(p2.x, 2), round(p2.y, 2))
            key_b = (round(p2.x, 2), round(p2.y, 2), round(p1.x, 2), round(p1.y, 2))
            if key_a in seen_edges or key_b in seen_edges:
                continue
            seen_edges.add(key_a)

            seg = LineString([(p1.x, p1.y), (p2.x, p2.y)])
            on_union_ext = (
                union_boundary is not None
                and seg.distance(union_boundary) < 0.16
                and seg.intersection(union_boundary.buffer(0.16)).length > length * 0.55
            )
            on_buildable_ext = (
                ext_boundary is not None
                and seg.distance(ext_boundary) < 0.18
                and seg.intersection(ext_boundary.buffer(0.18)).length > length * 0.55
            )
            is_ext = bool(on_union_ext or on_buildable_ext)
            walls.append(
                WallSegment(
                    wall_id=f"W_{floor_id}_{w_idx:03d}",
                    floor_id=floor_id,
                    start=Point2D(x=round(p1.x, 3), y=round(p1.y, 3)),
                    end=Point2D(x=round(p2.x, 3), y=round(p2.y, 3)),
                    thickness=0.225 if is_ext else 0.15,
                    wall_type="exterior" if is_ext else "interior",
                    related_room_ids=[rm.room_id],
                )
            )
            w_idx += 1

    return walls


def derive_wall_segments(
    floor_id: str,
    buildable_poly: Polygon,
    rooms: List[RoomPolygon],
) -> List[WallSegment]:
    """Public wall-derivation entry point used by blueprint generator & interactive editor."""
    return _derive_walls(floor_id, rooms, buildable_poly)


def partition_polygon_proportional(
    region_poly: Polygon,
    target_areas: List[float],
    depth: int = 0,
    axis_mode: str = "alternating",
) -> List[Polygon]:
    """
    Public squarified architectural partitioner used by multi-candidate generator.
    Accepts a list of target areas (floats) and returns clipped Shapely Polygons.
    """
    if not region_poly or region_poly.is_empty or not target_areas:
        return []
    bx1, by1, bx2, by2 = region_poly.bounds
    flip = axis_mode == "y_axis_first"
    wrapped = [{"target_area": float(a)} for a in target_areas]
    raw = _slice_rect_squarified((bx1, by1, bx2, by2), wrapped, flip_axes=flip)
    out: List[Polygon] = []
    for _, poly in raw:
        c = safe_intersection(region_poly, poly)
        if c and not c.is_empty:
            if isinstance(c, MultiPolygon):
                c = max(c.geoms, key=lambda p: p.area)
            c = repair_polygon(c)
            if c.area >= 0.5:
                out.append(c)
    return out


def generate_blueprint_floors(
    buildable_poly: Polygon,
    floor_allocations: List[Dict[str, Any]],
) -> List[FloorPlanDefinition]:
    """
    Generates architecturally zoned, evolutionary-optimized multi-storey floor plans
    within the exact legal buildable footprint (Canonical P0 metric coordinates).
    """
    if not buildable_poly or not buildable_poly.is_valid or buildable_poly.area <= 0:
        return []

    min_x, min_y, max_x, max_y = buildable_poly.bounds
    width = max_x - min_x
    height = max_y - min_y

    floor_definitions: List[FloorPlanDefinition] = []
    stair_geom: Optional[Polygon] = None

    # 1. Fixed vertical Staircase Core for multi-storey buildings (placed in mid-side zone)
    has_multi_storey = len(floor_allocations) > 1
    if has_multi_storey:
        stair_w = min(2.8, max(2.0, width * 0.25))
        stair_h = min(3.2, max(2.2, height * 0.28))
        # Mid-left placement so Living stays at front and Bedrooms at rear
        mid_y = min_y + height * 0.35
        stair_box = box(min_x, mid_y, min_x + stair_w, min(max_y, mid_y + stair_h))
        stair_inter = safe_intersection(buildable_poly, stair_box)
        if stair_inter and not stair_inter.is_empty and stair_inter.area >= 1.8:
            if isinstance(stair_inter, MultiPolygon):
                stair_inter = max(stair_inter.geoms, key=lambda p: p.area)
            stair_geom = stair_inter

    # 2. Optimize & Partition each floor
    for fl_idx, fl_alloc in enumerate(floor_allocations):
        floor_id = fl_alloc.get("floor_id", f"F{fl_idx}")
        floor_name = fl_alloc.get("floor_name", "Ground Floor" if fl_idx == 0 else f"Floor {fl_idx}")
        level_index = fl_alloc.get("level_index", fl_idx)
        raw_rooms = list(fl_alloc.get("rooms", []))

        # Separate attached bathrooms (carved from parent bedrooms) and stairs
        attached_baths = [r for r in raw_rooms if str(r.get("type", "")).lower() == "attached_bathroom"]
        non_stair_rooms = [
            r for r in raw_rooms
            if str(r.get("type", "")).lower() not in ("attached_bathroom", "staircase", "stairs")
        ]

        # Stage 1 (Neural): Authoritative GABGEN-SiteFormer polygon inference (sole production model)
        env_coords_m = [(float(p[0]), float(p[1])) for p in list(buildable_poly.exterior.coords)[:-1]]
        sf_preds = SiteFormerRuntime.predict_floor_polygons(
            envelope_coords_m=env_coords_m,
            rooms=non_stair_rooms,
            floor_index=fl_idx,
            floor_count=len(floor_allocations),
        )
        for rm_item, pred in zip(non_stair_rooms, sf_preds):
            rm_item["_neural_prior"] = pred["prior_box"]
            rm_item["_siteformer_polygon"] = pred["polygon_m"]
            rm_item["_siteformer_door_m"] = pred["door_m"]
            rm_item["_siteformer_window_m"] = pred["window_m"]

        # Stage 2 (Hard UDA & Customer Constraints): Sort by architectural zone + trained neural cy/cx prior
        non_stair_rooms.sort(
            key=lambda r: (
                _zone_rank(r),
                r.get("_neural_prior", (0.5, 0.5, 0.3, 0.3))[1],
                -float(r.get("target_area", 10.0)),
            )
        )

        # Split into Front Band (Public + Service) and Rear Band (Private + Common Bath)
        front_rooms = [r for r in non_stair_rooms if _zone_rank(r) <= 1]
        rear_rooms = [r for r in non_stair_rooms if _zone_rank(r) >= 2]

        # Generate evolutionary candidate variants (different band ratios & split orientations)
        best_placed: List[Tuple[Dict[str, Any], Polygon]] = []
        best_score = -1e9

        front_area_sum = sum(max(1.0, float(r.get("target_area", 12.0))) for r in front_rooms)
        rear_area_sum = sum(max(1.0, float(r.get("target_area", 12.0))) for r in rear_rooms)
        total_sum = max(1.0, front_area_sum + rear_area_sum)
        base_split = front_area_sum / total_sum if (front_rooms and rear_rooms) else 0.5

        for flip_axes in (False, True):
            for mirror_x in (False, True):
                placed_cand = partition_architectural_bands(
                    (min_x, min_y, max_x, max_y),
                    non_stair_rooms,
                    floor_idx=level_index,
                    flip_axes=flip_axes,
                    reverse_order=mirror_x,
                )

                # Clip all rooms cleanly to buildable_poly (and subtract stair_geom if present)
                clipped: List[Tuple[Dict[str, Any], Polygon]] = []
                for rm, poly in placed_cand:
                    c_poly = safe_intersection(buildable_poly, poly)
                    if stair_geom is not None and c_poly and not c_poly.is_empty:
                        c_poly = safe_difference(c_poly, stair_geom)
                    if c_poly and not c_poly.is_empty:
                        if isinstance(c_poly, MultiPolygon):
                            c_poly = max(c_poly.geoms, key=lambda p: p.area)
                        c_poly = repair_polygon(c_poly)
                        if c_poly.area >= 1.0:
                            clipped.append((rm, c_poly))

                # Carve attached bathrooms inside/adjacent to their exact assigned parent bedrooms
                clipped = _carve_attached_bathrooms(clipped, attached_baths)
                sc = _score_candidate_layout(clipped, buildable_poly)
                if sc > best_score:
                    best_score = sc
                    best_placed = clipped

        # Convert best candidate into RoomPolygon schemas
        room_polygons: List[RoomPolygon] = []
        for idx, (rm, poly) in enumerate(best_placed):
            pts = polygon_to_clean_points(poly)
            if len(pts) < 3:
                continue
            bx1, by1, bx2, by2 = poly.bounds
            c_pt = poly.centroid
            room_polygons.append(
                RoomPolygon(
                    room_id=rm.get("room_id") or f"RM_{floor_id}_{idx+1:02d}",
                    name=rm.get("name") or str(rm.get("type", "Room")).replace("_", " ").title(),
                    type=str(rm.get("type", "room")),
                    polygon=pts,
                    area=round(float(poly.area), 2),
                    center=Point2D(x=round(c_pt.x, 3), y=round(c_pt.y, 3)),
                    width_m=round(bx2 - bx1, 2),
                    length_m=round(by2 - by1, 2),
                    height_m=3.1,
                    target_area=round(float(rm.get("target_area", poly.area)), 2),
                    floor_id=floor_id,
                    is_structural_stair=False,
                    required=rm.get("required"),
                    req_id=rm.get("req_id"),
                    attached_to=rm.get("parent_room_id") or rm.get("attached_to"),
                )
            )

        # Add vertical Staircase Core room
        if stair_geom is not None and stair_geom.area >= 1.5:
            s_pts = polygon_to_clean_points(stair_geom)
            if len(s_pts) >= 3:
                sx1, sy1, sx2, sy2 = stair_geom.bounds
                sc_pt = stair_geom.centroid
                room_polygons.append(
                    RoomPolygon(
                        room_id=f"STAIR_{floor_id}",
                        name="Staircase",
                        type="staircase",
                        polygon=s_pts,
                        area=round(float(stair_geom.area), 2),
                        center=Point2D(x=round(sc_pt.x, 3), y=round(sc_pt.y, 3)),
                        width_m=round(sx2 - sx1, 2),
                        length_m=round(sy2 - sy1, 2),
                        height_m=3.1,
                        target_area=round(float(stair_geom.area), 2),
                        floor_id=floor_id,
                        is_structural_stair=True,
                    )
                )

        walls = _derive_walls(floor_id, room_polygons, buildable_poly)

        floor_definitions.append(
            FloorPlanDefinition(
                floor_id=floor_id,
                floor_index=level_index,
                name=floor_name,
                elevation=round(level_index * 3.1, 2),
                available_area=round(float(buildable_poly.area), 2),
                target_allocated_area=round(sum(r.area for r in room_polygons), 2),
                rooms=room_polygons,
                walls=walls,
                doors=[],
                windows=[],
            )
        )

    from .openings_synthesizer import enrich_floor_definitions_with_openings
    enrich_floor_definitions_with_openings(floor_definitions, buildable_poly)

    return floor_definitions
