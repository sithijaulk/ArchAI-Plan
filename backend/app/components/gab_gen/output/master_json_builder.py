"""
GAB-Gen Centralized Master JSON builder.
Strictly adheres to non-destructive data principle:
- Accepts existing_master_json and deepcopies it.
- Updates ONLY GAB-owned sections:
    input_metadata
    survey_extraction
    land_info
    geometry_validation
    regulatory_rules
    buildable_footprint
    client_requirements
    space_allocation
    floor_plan
    gab_gen_validation
    processing.gab_gen
- Preserves all unrelated sections (e.g., structural_rectification, interior_layout, exterior_landscape, etc.).
"""
import copy
from typing import Any, Dict, List, Optional
from ..schemas import (
    ManualSurveyExtractionRequest,
    ClientRequirementsInput,
    FloorPlanDefinition,
    ValidationResult,
    RegulatoryRule,
    FloorPlanCandidate
)

SCHEMA_VERSION = "2.1.0"
GAB_GEN_VERSION = "1.5.0"
SUPPORTED_SCHEMA_VERSIONS = {"1.0.0", "1.1.0", "2.0.0", "2.1.0"}


def migrate_master_json_schema(master_json: Dict[str, Any]) -> Dict[str, Any]:
    """
    Validates and deterministically migrates Master JSON to current SCHEMA_VERSION (2.1.0).
    Non-destructive: preserves all existing namespaces (e.g. elia, esai, vsai) byte-equivalently.
    Raises ValueError if master_json has an incompatible future version.
    """
    if not isinstance(master_json, dict):
        raise ValueError("Master JSON must be a dictionary.")

    mj = copy.deepcopy(master_json)
    raw_version = mj.get("schema_version", "1.0.0")

    # Semantic major version check
    try:
        major = int(str(raw_version).split(".")[0])
    except Exception:
        major = 1

    current_major = int(SCHEMA_VERSION.split(".")[0])
    if major > current_major:
        raise ValueError(f"Unsupported future Master JSON schema version '{raw_version}'. Current major version is {current_major}.")

    # Migration 1: Default top-level properties
    if "units" not in mj:
        mj["units"] = "meters"
    if "edit_history" not in mj:
        mj["edit_history"] = []

    # Migration 2: Candidate Generation section
    if "candidate_generation" not in mj and "floor_plan" in mj and mj["floor_plan"].get("floors"):
        # Backfill candidate_generation from existing single layout
        cand_id = "FP_CANDIDATE_001"
        mj["candidate_generation"] = {
            "generation_run_id": f"RUN_LEGACY_{mj.get('project_id', '000')[:8]}",
            "generator_version": GAB_GEN_VERSION,
            "feature_schema_version": "1.0.0",
            "ranking_method": "legacy_preserved",
            "requested_candidate_count": 1,
            "feasible_candidate_count": 1,
            "rejected_candidate_count": 0,
            "selected_candidate_id": cand_id,
            "candidates": [
                {
                    "candidate_id": cand_id,
                    "rank": 1,
                    "composite_score": 100.0,
                    "feasibility_status": "feasible",
                    "footprint_variant": "legacy",
                    "building_footprint_polygon": mj.get("building_footprint", {}).get("polygon", []),
                    "building_footprint_area_sqm": mj.get("building_footprint", {}).get("area", 0.0),
                    "floors": mj.get("floor_plan", {}).get("floors", []),
                    "roof_geometry": mj.get("roof_geometry")
                }
            ]
        }

    # Migration 3: Survey provenance & scale origin defaults
    survey = mj.get("survey_extraction")
    if isinstance(survey, dict):
        if "georeference_status" not in survey:
            survey["georeference_status"] = "unreferenced_local"
        if "selected_page_number" not in survey:
            survey["selected_page_number"] = 1
        if "total_pages" not in survey:
            survey["total_pages"] = 1

    # Upgrade to current schema version
    mj["schema_version"] = SCHEMA_VERSION
    return mj


def build_gab_master_json(
    project_id: str,
    project_name: str,
    survey_request: ManualSurveyExtractionRequest,
    reconstructed_data: Dict[str, Any],
    requirements: ClientRequirementsInput,
    rules: List[RegulatoryRule],
    buildable_data: Dict[str, Any],
    allocation_data: Dict[str, Any],
    floors: List[FloorPlanDefinition],
    validation: ValidationResult,
    file_metadata: Optional[Dict[str, Any]] = None,
    existing_master_json: Optional[Dict[str, Any]] = None,
    candidates: Optional[List[FloorPlanCandidate]] = None,
    selected_candidate_id: Optional[str] = None,
    generation_metadata: Optional[Dict[str, Any]] = None
) -> Dict[str, Any]:
    """
    Constructs or non-destructively merges GAB-Gen results into Centralized Master JSON.
    """
    # 1. Strict Project Isolation — NEVER silently overwrite another project's Master JSON
    if existing_master_json and existing_master_json.get("project_id"):
        existing_pid = str(existing_master_json["project_id"])
        if existing_pid != str(project_id):
            raise ValueError(
                f"PROJECT_ISOLATION_VIOLATION: existing_master_json belongs to project '{existing_pid}', "
                f"cannot merge/overwrite for active project '{project_id}'."
            )

    mj = copy.deepcopy(existing_master_json or {})

    # Top-level immutable project identity + unique UUID4 generation run ID + monotonic revision
    import uuid
    from datetime import datetime, timezone
    mj["project_id"] = project_id
    mj["project_name"] = project_name
    mj["generation_run_id"] = f"RUN_{uuid.uuid4().hex}"
    mj["project_revision"] = int(mj.get("project_revision", 0)) + 1
    mj["generation_timestamp"] = datetime.now(timezone.utc).isoformat()
    mj["schema_version"] = mj.get("schema_version") or SCHEMA_VERSION
    mj["units"] = "meters"

    # Merge input_metadata
    input_meta = mj.get("input_metadata", {})
    if file_metadata:
        input_meta["source_file"] = file_metadata
    input_meta["declared_land_extent"] = {
        "value": requirements.declared_land_extent,
        "unit": requirements.declared_land_unit.value if hasattr(requirements.declared_land_unit, "value") else str(requirements.declared_land_unit)
    }
    input_meta["scale"] = {"ratio": requirements.drawing_scale or "1:100"}
    if requirements.source_notes:
        input_meta["source_notes"] = requirements.source_notes
    if requirements.regulatory_context:
        input_meta["regulatory_context"] = requirements.regulatory_context.model_dump()
    mj["input_metadata"] = input_meta

    # GAB-owned domain sections
    survey_dict = survey_request.model_dump()
    mj["survey_extraction"] = {
        "provider": survey_request.source.value if hasattr(survey_request.source, "value") else str(survey_request.source),
        "north_angle": survey_request.north_angle,
        "north_angle_origin": survey_request.north_angle_origin,
        "reference_edge": survey_request.reference_edge,
        "verification_status": survey_request.verification_status.value if hasattr(survey_request.verification_status, "value") else str(survey_request.verification_status),
        "verified_by_user": survey_request.verified_by_user,
        "verified_at": survey_request.verified_at,
        "drawing_scale": survey_request.drawing_scale,
        "drawing_scale_origin": survey_request.drawing_scale_origin,
        "selected_page_number": survey_request.selected_page_number,
        "total_pages": survey_request.total_pages,
        "georeference_status": survey_request.georeference_status.value if hasattr(survey_request.georeference_status, "value") else str(survey_request.georeference_status),
        "crs_identifier": survey_request.crs_identifier,
        "edges": [e.model_dump() for e in survey_request.edges]
    }

    land_poly_pts = reconstructed_data.get("bowditch_adjusted_vertices") or reconstructed_data.get("vertices", [])
    # Resolve verified site location — never fabricate static Colombo coordinates
    req_lat = getattr(requirements, "latitude", None) if requirements else None
    req_lng = getattr(requirements, "longitude", None) if requirements else None
    req_city = getattr(requirements, "district", None) or getattr(requirements, "local_authority", None) if requirements else None
    has_verified_coords = isinstance(req_lat, (int, float)) and isinstance(req_lng, (int, float))
    resolved_location = {
        "latitude": float(req_lat) if has_verified_coords else None,
        "longitude": float(req_lng) if has_verified_coords else None,
        "timezone": "Asia/Colombo",
        "city": str(req_city) if req_city else "unknown",
        "country": "Sri Lanka",
        "verification_status": "USER_VERIFIED" if has_verified_coords else "UNKNOWN_LOCATION",
    }

    mj["land_boundary_polygon"] = land_poly_pts
    mj["land_info"] = {
        "land_boundary_polygon": land_poly_pts,
        "boundary_polygon": land_poly_pts,
        "mathematical_polygon": land_poly_pts,
        "source_land_polygon": reconstructed_data.get("vertices", []),
        "bowditch_adjusted_polygon": reconstructed_data.get("bowditch_adjusted_vertices", []),
        "traverse_adjustment_method": reconstructed_data.get("traverse_adjustment_method", "none"),
        "reconstructed_area": reconstructed_data.get("reconstructed_area", 0.0),
        "declared_area": validation.declared_area_sqm or 0.0,
        "perimeter": reconstructed_data.get("perimeter", 0.0),
        "coordinate_origin": reconstructed_data.get("coordinate_origin", "P0 local"),
        "location": resolved_location,
    }
    mj["location"] = resolved_location

    mj["geometry_validation"] = {
        "valid": reconstructed_data.get("is_valid", False),
        "closure_error": reconstructed_data.get("closure_error", 0.0),
        "relative_error": reconstructed_data.get("relative_error", 0.0),
        "warnings": reconstructed_data.get("warnings", [])
    }

    from ..model_runtime.siteformer import SiteFormerRuntime
    mj["model_provenance"] = {
        "authoritative_model": "GABGEN-SiteFormer",
        "siteformer": SiteFormerRuntime.get_status(),
        "structural_verification_status": "REQUIRES_STRUCTURAL_REVIEW",
    }

    # Enhanced Regulatory Provenance in Master JSON
    reg_res_dict = validation.regulatory_resolution.model_dump() if validation.regulatory_resolution else None
    mj["regulatory_rules"] = {
        "jurisdiction": rules[0].jurisdiction_id if rules else "none",
        "regulatory_resolution": reg_res_dict,
        "source_registry_version": "1.0.0",
        "authority_registry_version": "1.0.0",
        "compliance_verdict": validation.compliance_verdict.value if hasattr(validation.compliance_verdict, "value") else str(validation.compliance_verdict),
        "unresolved_requirements": validation.unresolved_requirements,
        "conflicting_requirements": validation.conflicting_requirements,
        "site_restriction_summary": validation.site_restriction_summary,
        "applied_rules": [r.model_dump() for r in rules]
    }

    mj["buildable_footprint"] = {
        "polygon": buildable_data.get("polygon", []),
        "area": buildable_data.get("area", 0.0),
        "valid": buildable_data.get("valid", False),
        "provisional": buildable_data.get("provisional", False),
        "provisional_reasons": buildable_data.get("provisional_reasons", []),
        "preview_label": buildable_data.get("preview_label", "BUILDABLE ENVELOPE")
    }

    mj["client_requirements"] = requirements.model_dump()

    mj["space_allocation"] = {
        "provider": allocation_data.get("provider", "rule_based_baseline"),
        "model_version": allocation_data.get("model_version"),
        "total_demanded_area": allocation_data.get("total_demanded_area", 0.0),
        "total_capacity": allocation_data.get("total_capacity", 0.0),
        "floors": allocation_data.get("floors", [])
    }

    # Active / Selected Floor Plan Definition (Directly consumed by 2D/3D Viewer, VSAI, ESAI and ELIA)
    flat_rooms = []
    flat_walls = []
    flat_doors = []
    flat_windows = []
    for fl in floors:
        fl_dict = fl.model_dump()
        for rm in fl_dict.get("rooms", []):
            rm_copy = dict(rm)
            # Ensure 'id' alias exists for VSAI and other components
            if "id" not in rm_copy and "room_id" in rm_copy:
                rm_copy["id"] = rm_copy["room_id"]
            flat_rooms.append(rm_copy)
        for w in fl_dict.get("walls", []):
            flat_walls.append(w)
        for d in fl_dict.get("doors", []):
            d_copy = dict(d)
            if "id" not in d_copy and "door_id" in d_copy:
                d_copy["id"] = d_copy["door_id"]
            if "name" not in d_copy:
                d_copy["name"] = "Door"
            flat_doors.append(d_copy)
        for win in fl_dict.get("windows", []):
            win_copy = dict(win)
            if "id" not in win_copy and "window_id" in win_copy:
                win_copy["id"] = win_copy["window_id"]
            if "name" not in win_copy:
                win_copy["name"] = "Window"
            flat_windows.append(win_copy)

    mj["floor_plan"] = {
        "floors": [fl.model_dump() for fl in floors],
        "rooms": flat_rooms,
        "walls": flat_walls,
        "doors": flat_doors,
        "windows": flat_windows,
        "units": "meters",
    }

    # Roof Geometry (Vectorized Canonical P0 coordinates)
    from ..blueprint.roof_generator import generate_roof_geometry
    from shapely.geometry import Polygon
    shapely_buildable = buildable_data.get("shapely_polygon")
    if shapely_buildable is None and buildable_data.get("polygon"):
        pts = []
        for p in buildable_data.get("polygon", []):
            if isinstance(p, dict):
                pts.append((p.get("x", 0.0), p.get("y", 0.0)))
            elif isinstance(p, (list, tuple)) and len(p) >= 2:
                pts.append((p[0], p[1]))
        if len(pts) >= 3:
            shapely_buildable = Polygon(pts)

    roof_geom = generate_roof_geometry(
        building_footprint_poly=shapely_buildable,
        roof_pref=requirements.roof_preference
    )
    mj["roof_geometry"] = roof_geom.model_dump()

    # Active Building Footprint
    footprint_poly = buildable_data.get("polygon", [])
    mj["house_exterior_polygon"] = footprint_poly
    mj["building_footprint"] = {
        "candidate_id": selected_candidate_id or "FP_CANDIDATE_001",
        "shape_type": "conformal_offset",
        "polygon": footprint_poly,
        "house_exterior_polygon": footprint_poly,
        "area": buildable_data.get("area", 0.0)
    }

    # Phase 5: Multi-Candidate Floor Plan Options & Selection Pool
    cands_list = [c.model_dump() for c in (candidates or [])]
    mj["candidate_generation"] = {
        "generation_run_id": (generation_metadata or {}).get("generation_run_id", f"RUN_{project_id[:8]}"),
        "generator_version": GAB_GEN_VERSION,
        "feature_schema_version": "1.0.0",
        "ranking_method": (generation_metadata or {}).get("ranking_method", "heuristic_v1"),
        "requested_candidate_count": (generation_metadata or {}).get("requested_candidate_count", len(cands_list)),
        "feasible_candidate_count": len(cands_list),
        "rejected_candidate_count": (generation_metadata or {}).get("rejected_candidate_count", 0),
        "selected_candidate_id": selected_candidate_id or (cands_list[0]["candidate_id"] if cands_list else None),
        "candidates": cands_list
    }

    mj["gab_gen_validation"] = validation.model_dump()

    # Preserve or initialize edit history
    mj["edit_history"] = mj.get("edit_history", [])

    # Update processing state under GAB key without modifying other components
    processing = mj.get("processing", {})
    processing["gab_gen"] = {
        "status": validation.status,
        "stage": "stage_1",
        "gab_gen_version": GAB_GEN_VERSION,
        "survey_provider": survey_request.source.value if hasattr(survey_request.source, "value") else str(survey_request.source),
        "allocation_provider": allocation_data.get("provider", "rule_based_baseline"),
        "candidate_count": len(cands_list),
        "selected_candidate_id": selected_candidate_id or (cands_list[0]["candidate_id"] if cands_list else None)
    }
    mj["processing"] = processing

    return mj

