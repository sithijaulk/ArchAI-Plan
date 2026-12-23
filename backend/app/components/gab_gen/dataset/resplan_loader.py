"""
Validated ResPlan Dataset Loader & Canonical GABGEN Training Schema.

Loads the official Kaggle ResPlan.pkl (https://www.kaggle.com/datasets/resplan/resplan)
with strict geometry validation, metric-coordinate preservation, 4-edge-type graph parsing,
room category normalization, duplicate leakage detection, and building-level split checks.

SECURITY: Only deserialize trusted official ResPlan.pkl files (never untrusted user uploads).
"""
from __future__ import annotations

import hashlib
import json
import os
import pickle
from dataclasses import dataclass, field
from typing import Any, Dict, List, Optional, Tuple

from shapely.geometry import Polygon, MultiPolygon, shape as shapely_shape
from shapely.validation import explain_validity

# Documented canonical room category mapping (ResPlan -> GABGEN canonical classes)
CANONICAL_ROOM_CATEGORIES: List[str] = [
    "living",
    "dining",
    "kitchen",
    "bedroom",
    "master_bedroom",
    "bathroom",
    "attached_bathroom",
    "balcony",
    "verandah",
    "garage",
    "staircase",
    "corridor",
    "storage",
    "study",
    "utility",
    "other",
]

ROOM_CATEGORY_TO_ID: Dict[str, int] = {cat: idx for idx, cat in enumerate(CANONICAL_ROOM_CATEGORIES)}

RESPLAN_ALIAS_MAP: Dict[str, str] = {
    "living": "living",
    "living_room": "living",
    "livingroom": "living",
    "lounge": "living",
    "hall": "living",
    "dining": "dining",
    "dining_room": "dining",
    "kitchen": "kitchen",
    "pantry": "kitchen",
    "bedroom": "bedroom",
    "bed": "bedroom",
    "master_bedroom": "master_bedroom",
    "master": "master_bedroom",
    "bathroom": "bathroom",
    "bath": "bathroom",
    "toilet": "bathroom",
    "wc": "bathroom",
    "washroom": "bathroom",
    "attached_bathroom": "attached_bathroom",
    "ensuite": "attached_bathroom",
    "balcony": "balcony",
    "terrace": "balcony",
    "loggia": "balcony",
    "verandah": "verandah",
    "porch": "verandah",
    "garage": "garage",
    "car_porch": "garage",
    "parking": "garage",
    "stair": "staircase",
    "stairs": "staircase",
    "staircase": "staircase",
    "corridor": "corridor",
    "hallway": "corridor",
    "passage": "corridor",
    "lobby": "corridor",
    "foyer": "corridor",
    "entry": "corridor",
    "storage": "storage",
    "closet": "storage",
    "wardrobe": "storage",
    "store": "storage",
    "study": "study",
    "office": "study",
    "utility": "utility",
    "laundry": "utility",
}

# Documented ResPlan 4 graph edge categories
GRAPH_EDGE_TYPES: Dict[str, int] = {
    "door_connection": 0,
    "shared_wall": 1,
    "open_passage": 2,
    "vertical_or_outdoor": 3,
}


@dataclass
class CanonicalRoomRecord:
    room_id: str
    category: str
    category_id: int
    polygon_m: List[Tuple[float, float]]
    area_sqm: float
    centroid_m: Tuple[float, float]
    floor_index: int = 0


@dataclass
class CanonicalGraphEdge:
    src_idx: int
    dst_idx: int
    edge_type: str
    edge_type_id: int


@dataclass
class CanonicalPlanSample:
    plan_id: str
    building_id: str
    split: str
    envelope_polygon_m: List[Tuple[float, float]]
    rooms: List[CanonicalRoomRecord]
    edges: List[CanonicalGraphEdge]
    doors_m: List[Tuple[float, float]] = field(default_factory=list)
    windows_m: List[Tuple[float, float]] = field(default_factory=list)
    floor_count: int = 1
    geometry_fingerprint: str = ""
    source_dataset: str = "resplan"


@dataclass
class ResPlanLoadReport:
    total_raw: int = 0
    valid_samples: int = 0
    rejected_samples: int = 0
    duplicate_fingerprints: int = 0
    split_counts: Dict[str, int] = field(default_factory=dict)
    rejection_reasons: Dict[str, int] = field(default_factory=dict)
    category_counts: Dict[str, int] = field(default_factory=dict)
    split_leakage_buildings: List[str] = field(default_factory=list)


def normalize_room_category(raw_label: Any) -> str:
    if raw_label is None:
        return "other"
    key = str(raw_label).strip().lower().replace(" ", "_").replace("-", "_")
    return RESPLAN_ALIAS_MAP.get(key, "other")


def _extract_polygon(geom_obj: Any) -> Optional[Polygon]:
    """Safely convert Shapely Polygon/MultiPolygon, GeoJSON dict, or coordinate list to a valid Polygon."""
    if geom_obj is None:
        return None
    poly: Optional[Polygon] = None
    if isinstance(geom_obj, Polygon):
        poly = geom_obj
    elif isinstance(geom_obj, MultiPolygon):
        geoms = list(geom_obj.geoms)
        if not geoms:
            return None
        poly = max(geoms, key=lambda g: g.area)
    elif isinstance(geom_obj, dict) and "type" in geom_obj:
        try:
            g = shapely_shape(geom_obj)
            return _extract_polygon(g)
        except Exception:
            return None
    elif isinstance(geom_obj, (list, tuple)) and len(geom_obj) >= 3:
        try:
            pts = []
            for p in geom_obj:
                if isinstance(p, (list, tuple)) and len(p) >= 2:
                    pts.append((float(p[0]), float(p[1])))
                elif isinstance(p, dict) and "x" in p and "y" in p:
                    pts.append((float(p["x"]), float(p["y"])))
            if len(pts) >= 3:
                poly = Polygon(pts)
        except Exception:
            return None
    if poly is None or poly.is_empty:
        return None
    if not poly.is_valid:
        poly = poly.buffer(0)
        if isinstance(poly, MultiPolygon):
            poly = max(list(poly.geoms), key=lambda g: g.area)
    if not isinstance(poly, Polygon) or not poly.is_valid or poly.area < 0.25:
        return None
    return poly


def _polygon_to_coords(poly: Polygon, max_vertices: int = 16) -> List[Tuple[float, float]]:
    coords = list(poly.exterior.coords)[:-1]
    if len(coords) > max_vertices:
        simplified = poly.simplify(0.05, preserve_topology=True)
        if isinstance(simplified, Polygon) and len(simplified.exterior.coords) >= 4:
            coords = list(simplified.exterior.coords)[:-1]
    return [(round(float(x), 4), round(float(y), 4)) for x, y in coords[:max_vertices]]


def compute_geometry_fingerprint(envelope: List[Tuple[float, float]], rooms: List[CanonicalRoomRecord]) -> str:
    """Deterministic hash of normalized room categories + rounded areas for duplicate leakage auditing."""
    sig = sorted((r.category, round(r.area_sqm, 1)) for r in rooms)
    payload = json.dumps({"n_env": len(envelope), "rooms": sig}, sort_keys=True).encode("utf-8")
    return hashlib.sha256(payload).hexdigest()[:16]


def load_resplan_pickle(
    pkl_path: str,
    max_samples: Optional[int] = None,
    trusted_sha256: Optional[str] = None,
) -> Tuple[List[CanonicalPlanSample], ResPlanLoadReport]:
    """
    Load and validate the official ResPlan.pkl dataset.
    Raises FileNotFoundError if pkl_path does not exist, and ValueError if trusted_sha256 mismatches.
    """
    if not os.path.exists(pkl_path):
        raise FileNotFoundError(
            f"ResPlan.pkl not found at '{pkl_path}'. Download the official dataset from "
            "https://www.kaggle.com/datasets/resplan/resplan and provide its path."
        )

    if trusted_sha256:
        h = hashlib.sha256()
        with open(pkl_path, "rb") as fh:
            for chunk in iter(lambda: fh.read(1 << 20), b""):
                h.update(chunk)
        actual = h.hexdigest()
        if actual.lower() != trusted_sha256.lower():
            raise ValueError(f"ResPlan.pkl SHA-256 mismatch: expected {trusted_sha256}, got {actual}")

    with open(pkl_path, "rb") as fh:
        raw_data = pickle.load(fh)

    if isinstance(raw_data, dict):
        items = list(raw_data.values())
    elif isinstance(raw_data, list):
        items = raw_data
    else:
        raise ValueError(f"Unsupported ResPlan.pkl root type: {type(raw_data).__name__}")

    if max_samples is not None:
        items = items[:max_samples]

    report = ResPlanLoadReport(total_raw=len(items))
    samples: List[CanonicalPlanSample] = []
    seen_fingerprints: set[str] = set()
    building_splits: Dict[str, set[str]] = {}

    for idx, entry in enumerate(items):
        if not isinstance(entry, dict):
            report.rejected_samples += 1
            report.rejection_reasons["non_dict_entry"] = report.rejection_reasons.get("non_dict_entry", 0) + 1
            continue

        plan_id = str(entry.get("id") or entry.get("plan_id") or f"resplan_{idx}")
        building_id = str(entry.get("building_id") or plan_id.split("_floor")[0])
        split = str(entry.get("split") or "unassigned").lower()

        # Extract rooms from standard ResPlan dict keys
        rooms_out: List[CanonicalRoomRecord] = []
        raw_rooms = entry.get("rooms")
        if isinstance(raw_rooms, list):
            for r_idx, r in enumerate(raw_rooms):
                if not isinstance(r, dict):
                    continue
                poly = _extract_polygon(r.get("polygon") or r.get("geometry") or r.get("geom"))
                if poly is None:
                    continue
                cat = normalize_room_category(r.get("type") or r.get("category") or r.get("label"))
                c = poly.centroid
                rooms_out.append(
                    CanonicalRoomRecord(
                        room_id=str(r.get("id") or f"{plan_id}_r{r_idx}"),
                        category=cat,
                        category_id=ROOM_CATEGORY_TO_ID[cat],
                        polygon_m=_polygon_to_coords(poly),
                        area_sqm=round(float(poly.area), 3),
                        centroid_m=(round(float(c.x), 4), round(float(c.y), 4)),
                        floor_index=int(r.get("floor_index", 0)),
                    )
                )
        else:
            # Alternative ResPlan schema where room categories are top-level keys holding Polygon/MultiPolygon
            for key, val in entry.items():
                if key in {"id", "plan_id", "building_id", "split", "graph", "wall", "walls", "door", "doors", "window", "windows", "inner", "outer", "front_door"}:
                    continue
                cat = normalize_room_category(key)
                if cat == "other" and key.lower() not in {"other", "misc"}:
                    continue
                geoms = list(val.geoms) if isinstance(val, MultiPolygon) else [val]
                for g_i, g in enumerate(geoms):
                    poly = _extract_polygon(g)
                    if poly is None:
                        continue
                    c = poly.centroid
                    rooms_out.append(
                        CanonicalRoomRecord(
                            room_id=f"{plan_id}_{cat}_{g_i}",
                            category=cat,
                            category_id=ROOM_CATEGORY_TO_ID[cat],
                            polygon_m=_polygon_to_coords(poly),
                            area_sqm=round(float(poly.area), 3),
                            centroid_m=(round(float(c.x), 4), round(float(c.y), 4)),
                        )
                    )

        if len(rooms_out) < 2:
            report.rejected_samples += 1
            report.rejection_reasons["insufficient_valid_rooms"] = report.rejection_reasons.get("insufficient_valid_rooms", 0) + 1
            continue

        # Extract building envelope (never treat this as a cadastral land parcel!)
        env_poly = _extract_polygon(entry.get("outer") or entry.get("inner") or entry.get("envelope") or entry.get("footprint"))
        if env_poly is None:
            from shapely.ops import unary_union
            union_geom = unary_union([Polygon(r.polygon_m) for r in rooms_out])
            env_poly = _extract_polygon(union_geom)
        if env_poly is None:
            report.rejected_samples += 1
            report.rejection_reasons["invalid_envelope"] = report.rejection_reasons.get("invalid_envelope", 0) + 1
            continue

        env_coords = _polygon_to_coords(env_poly, max_vertices=24)

        # Parse graph edges if present (preserving documented 4 edge categories)
        edges_out: List[CanonicalGraphEdge] = []
        raw_graph = entry.get("graph")
        if raw_graph is not None and hasattr(raw_graph, "edges"):
            try:
                nodes_list = list(raw_graph.nodes())
                node_to_idx = {n: i for i, n in enumerate(nodes_list) if i < len(rooms_out)}
                for u, v, edata in raw_graph.edges(data=True):
                    if u in node_to_idx and v in node_to_idx:
                        etype = str((edata or {}).get("type") or (edata or {}).get("relation") or "shared_wall").lower()
                        if "door" in etype:
                            ecat = "door_connection"
                        elif "open" in etype or "pass" in etype:
                            ecat = "open_passage"
                        elif "stair" in etype or "ext" in etype or "out" in etype:
                            ecat = "vertical_or_outdoor"
                        else:
                            ecat = "shared_wall"
                        edges_out.append(
                            CanonicalGraphEdge(
                                src_idx=node_to_idx[u],
                                dst_idx=node_to_idx[v],
                                edge_type=ecat,
                                edge_type_id=GRAPH_EDGE_TYPES[ecat],
                            )
                        )
            except Exception:
                pass

        fp = compute_geometry_fingerprint(env_coords, rooms_out)
        if fp in seen_fingerprints:
            report.duplicate_fingerprints += 1
        seen_fingerprints.add(fp)

        building_splits.setdefault(building_id, set()).add(split)
        report.split_counts[split] = report.split_counts.get(split, 0) + 1
        for r in rooms_out:
            report.category_counts[r.category] = report.category_counts.get(r.category, 0) + 1

        samples.append(
            CanonicalPlanSample(
                plan_id=plan_id,
                building_id=building_id,
                split=split,
                envelope_polygon_m=env_coords,
                rooms=rooms_out,
                edges=edges_out,
                geometry_fingerprint=fp,
            )
        )
        report.valid_samples += 1

    # Audit building-level split leakage
    report.split_leakage_buildings = [b for b, sp_set in building_splits.items() if len(sp_set) > 1]
    return samples, report
