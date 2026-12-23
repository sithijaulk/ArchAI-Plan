"""
Space Allocation Interface and Providers.
Stage 1: RuleBasedSpaceAllocationProvider.
Loads baseline room target sizes from gab_baseline_room_program.json research configuration.
Preserves client preferred minimum areas as hard constraints.
Never silently shrinks mandatory rooms below required minimum targets.
"""
from abc import ABC, abstractmethod
import json
import os
from typing import Any, Dict, List, Optional
from ..schemas import ClientRequirementsInput, RoomPriority

_BASELINE_FILE = os.path.join(os.path.dirname(__file__), "..", "data", "gab_baseline_room_program.json")


def load_baseline_room_sizes() -> Dict[str, float]:
    """Loads research baseline sizing heuristics from JSON configuration."""
    defaults = {
        "living_room": 22.0,
        "family_living_area": 16.0,
        "dining_area": 14.0,
        "kitchen": 12.0,
        "pantry": 8.0,
        "master_bedroom": 16.0,
        "bedroom": 12.0,
        "attached_bathroom": 4.5,
        "common_bathroom": 3.0,  # Compact sanitary service zone (powder/shower room)
        "bathroom": 3.2,
        "study_office": 10.0,
        "utility_room": 6.0,
        "store_room": 4.0,
        "laundry": 4.0,
        "staircase": 7.5,
        "verandah": 7.0,
        "garage_parking": 18.0,
        "balcony": 6.0,
        "other": 10.0,
    }
    if os.path.exists(_BASELINE_FILE):
        try:
            with open(_BASELINE_FILE, "r", encoding="utf-8") as f:
                items = json.load(f)
                for item in items:
                    defaults[item["room_type"]] = float(item["recommended_area_sqm"])
        except Exception:
            pass
    return defaults


class SpaceAllocationProvider(ABC):
    @property
    @abstractmethod
    def provider_name(self) -> str:
        pass

    @property
    @abstractmethod
    def model_version(self) -> Optional[str]:
        pass

    @abstractmethod
    def allocate_space(
        self,
        buildable_area: float,
        requirements: ClientRequirementsInput,
        allow_adaptive_scaling: bool = False
    ) -> Dict[str, Any]:
        pass


class RuleBasedSpaceAllocationProvider(SpaceAllocationProvider):
    """
    Stage-1 deterministic baseline spatial allocator.
    Consumes buildable footprint area, storey count (1-4), requested room programme,
    amenities requirements, and floor preferences.
    Guarantees:
      - Mandatory room minimum target areas are NEVER silently scaled down in strict mode.
      - Staircase / vertical circulation core is reserved upfront in capacity check for multi-storey plans.
      - Floor overflow check accounts for the room being placed.
      - Supports adaptive proportional fitting when requested by application workflow.
    """

    @property
    def provider_name(self) -> str:
        return "rule_based_baseline"

    @property
    def model_version(self) -> Optional[str]:
        return None

    def allocate_space(
        self,
        buildable_area: float,
        requirements: ClientRequirementsInput,
        allow_adaptive_scaling: bool = False
    ) -> Dict[str, Any]:
        storey_count = max(1, min(15, requirements.storey_count))
        baseline_sizes = load_baseline_room_sizes()

        # Usable footprint floor capacity (~85% usable floor area accounting for circulation & walls)
        usable_floor_area = buildable_area * 0.85
        total_building_capacity = usable_floor_area * storey_count

        stair_size = baseline_sizes.get("staircase", 7.5)
        stair_reservation_per_floor = stair_size if storey_count > 1 else 0.0
        net_usable_per_floor = max(0.0, usable_floor_area - stair_reservation_per_floor)

        allocated_rooms: List[Dict[str, Any]] = []
        total_demanded_area = 0.0
        mandatory_demanded_area = 0.0

        # Step A: Translate explicit room programme from client requirements
        parking_mode = str(getattr(requirements, "parking_type", None) or "").lower().strip()
        # Normalize parking_mode: 'none' | 'external' | 'internal'
        if parking_mode in ("none", "no_parking", "epa"):
            effective_parking_mode = "none"
        elif parking_mode in ("external", "detached", "outdoor", "yard"):
            effective_parking_mode = "external"
        elif parking_mode in ("internal", "covered_garage", "open_carport", "attached"):
            effective_parking_mode = "internal"
        else:
            has_explicit_garage = any(req.type == "garage_parking" for req in requirements.rooms) or (requirements.parking_capacity or 0) > 0
            effective_parking_mode = "internal" if has_explicit_garage else "none"

        req_room_types = set()
        for req in requirements.rooms:
            # If user chose 'none' or 'external' parking, NEVER place garage inside the house floor plan!
            if req.type == "garage_parking" and effective_parking_mode in ("none", "external"):
                continue
            qty = req.quantity
            base_size = baseline_sizes.get(req.type, 10.0)
            target_size = req.preferred_min_area if (req.preferred_min_area and req.preferred_min_area > 0) else base_size
            req_room_types.add(req.type)

            for i in range(qty):
                room_entry = {
                    "req_id": f"{req.id}_{i+1}" if qty > 1 else req.id,
                    "type": req.type,
                    "name": req.custom_name or f"{req.type.replace('_', ' ').title()}" + (f" {i+1}" if qty > 1 else ""),
                    "target_area": round(target_size, 2),
                    "required": req.required,
                    "priority": req.priority.value if hasattr(req.priority, "value") else str(req.priority),
                    "floor_preference": str(req.floor_preference),
                    "floor_assignment_type": req.floor_assignment_type.value if hasattr(req.floor_assignment_type, "value") else str(req.floor_assignment_type),
                    "minimum_width_m": req.minimum_width_m,
                    "preferred_width_m": req.preferred_width_m,
                    "preferred_length_m": req.preferred_length_m,
                    "window_orientation_preference": req.window_orientation_preference,
                    "attached_to_room_id": getattr(req, "attached_to_room_id", None),
                    "has_attached_bathroom": getattr(req, "has_attached_bathroom", False),
                    "assigned_floor_index": 0,
                    "is_stair": False
                }
                allocated_rooms.append(room_entry)
                total_demanded_area += target_size
                if req.required:
                    mandatory_demanded_area += target_size

        # Step A.1: If no rooms were specified by user, auto-populate full standard residential baseline
        if not allocated_rooms:
            default_room_specs = [
                ("living_room", "Living Room", 22.0, "0", True, "high"),
                ("dining_area", "Dining Area", 14.0, "0", True, "high"),
                ("kitchen", "Kitchen", 12.0, "0", True, "high"),
                ("common_bathroom", "Common Bathroom", 3.5, "0", True, "medium"),
                ("master_bedroom", "Master Bedroom", 16.0, "1" if storey_count > 1 else "0", True, "high"),
                ("attached_bathroom", "Ensuite Attached Bath", 4.5, "1" if storey_count > 1 else "0", True, "high"),
                ("bedroom", "Bedroom 2", 12.0, "1" if storey_count > 1 else "0", True, "medium"),
            ]
            if storey_count > 1:
                default_room_specs.append(("balcony", "Balcony", 6.0, "1", False, "low"))

            for idx, (rtype, rname, rsize, rpref, reqd, prio) in enumerate(default_room_specs):
                att_to = "AUTO_MASTER_BED" if rtype == "attached_bathroom" else None
                req_id = "AUTO_MASTER_BED" if rtype == "master_bedroom" else f"AUTO_RM_{idx+1}"
                allocated_rooms.append({
                    "req_id": req_id,
                    "type": rtype,
                    "name": rname,
                    "target_area": rsize,
                    "required": reqd,
                    "priority": prio,
                    "floor_preference": rpref,
                    "floor_assignment_type": "preferred_floor",
                    "minimum_width_m": 3.0 if "living" in rtype else (2.4 if "bed" in rtype or "kit" in rtype else 1.5),
                    "preferred_width_m": None,
                    "preferred_length_m": None,
                    "window_orientation_preference": None,
                    "attached_to_room_id": att_to,
                    "has_attached_bathroom": rtype == "master_bedroom",
                    "assigned_floor_index": 0,
                    "is_stair": False
                })
                req_room_types.add(rtype)
                total_demanded_area += rsize
                if reqd:
                    mandatory_demanded_area += rsize

        # Step A.2: Ensure core Sri Lankan residential spaces exist (Front Verandah / Isthoppuwa, Living, Dining, Kitchen, Common Bath)
        if "verandah" not in req_room_types and "porch" not in req_room_types:
            ver_sz = baseline_sizes.get("verandah", 7.0)
            allocated_rooms.insert(0, {
                "req_id": "AUTO_VERANDAH",
                "type": "verandah",
                "name": "Front Verandah (Isthoppuwa)",
                "target_area": ver_sz,
                "required": True,
                "priority": "high",
                "floor_preference": "0",
                "floor_assignment_type": "required_floor",
                "minimum_width_m": 2.4,
                "preferred_width_m": None,
                "preferred_length_m": None,
                "window_orientation_preference": None,
                "attached_to_room_id": None,
                "has_attached_bathroom": False,
                "assigned_floor_index": 0,
                "is_stair": False
            })
            req_room_types.add("verandah")
            total_demanded_area += ver_sz
            mandatory_demanded_area += ver_sz

        if "living_room" not in req_room_types:
            liv_sz = baseline_sizes.get("living_room", 22.0)
            allocated_rooms.insert(0, {
                "req_id": "AUTO_LIVING_ROOM",
                "type": "living_room",
                "name": "Living Room",
                "target_area": liv_sz,
                "required": True,
                "priority": "high",
                "floor_preference": "0",
                "floor_assignment_type": "preferred_floor",
                "minimum_width_m": 3.0,
                "preferred_width_m": None,
                "preferred_length_m": None,
                "window_orientation_preference": None,
                "attached_to_room_id": None,
                "has_attached_bathroom": False,
                "assigned_floor_index": 0,
                "is_stair": False
            })
            req_room_types.add("living_room")
            total_demanded_area += liv_sz
            mandatory_demanded_area += liv_sz

        if "kitchen" not in req_room_types:
            kit_sz = baseline_sizes.get("kitchen", 12.0)
            allocated_rooms.append({
                "req_id": "AUTO_KITCHEN",
                "type": "kitchen",
                "name": "Kitchen",
                "target_area": kit_sz,
                "required": True,
                "priority": "high",
                "floor_preference": "0",
                "floor_assignment_type": "preferred_floor",
                "minimum_width_m": 2.4,
                "preferred_width_m": None,
                "preferred_length_m": None,
                "window_orientation_preference": None,
                "attached_to_room_id": None,
                "has_attached_bathroom": False,
                "assigned_floor_index": 0,
                "is_stair": False
            })
            req_room_types.add("kitchen")
            total_demanded_area += kit_sz
            mandatory_demanded_area += kit_sz

        if "common_bathroom" not in req_room_types and "bathroom" not in req_room_types:
            bath_sz = baseline_sizes.get("common_bathroom", 3.2)
            allocated_rooms.append({
                "req_id": "AUTO_COMMON_BATH",
                "type": "common_bathroom",
                "name": "Common Bathroom",
                "target_area": bath_sz,
                "required": True,
                "priority": "medium",
                "floor_preference": "0",
                "floor_assignment_type": "preferred_floor",
                "minimum_width_m": 1.5,
                "preferred_width_m": None,
                "preferred_length_m": None,
                "window_orientation_preference": None,
                "attached_to_room_id": None,
                "has_attached_bathroom": False,
                "assigned_floor_index": 0,
                "is_stair": False
            })
            req_room_types.add("common_bathroom")
            total_demanded_area += bath_sz
            mandatory_demanded_area += bath_sz

        # Step B: Connect convenience requirement toggles to room programme if not already explicitly in room list
        # 1. Parking capacity — ONLY include in floor plan when effective_parking_mode == 'internal'!
        if effective_parking_mode == "internal" and "garage_parking" not in req_room_types:
            bays = max(1, int(requirements.parking_capacity or 1))
            garage_size = baseline_sizes.get("garage_parking", 17.5) * bays
            allocated_rooms.append({
                "req_id": "REQ_GARAGE_AUTO",
                "type": "garage_parking",
                "name": f"Attached Car Porch ({bays} Bay)" if bays == 1 else f"Attached Car Porch ({bays} Bays)",
                "target_area": round(garage_size, 2),
                "required": True,
                "priority": "high",
                "floor_preference": "0",  # Ground floor front entrance zone mandatory
                "assigned_floor_index": 0,
                "is_stair": False
            })
            req_room_types.add("garage_parking")
            total_demanded_area += garage_size
            mandatory_demanded_area += garage_size

        # 2. Attached bathroom requirement
        if (requirements.attached_bathroom_count or 0) > 0 and "attached_bathroom" not in req_room_types:
            for b_idx in range(requirements.attached_bathroom_count):
                b_size = baseline_sizes.get("attached_bathroom", 4.5)
                allocated_rooms.append({
                    "req_id": f"REQ_ATT_BATH_{b_idx+1}",
                    "type": "attached_bathroom",
                    "name": f"Attached Bathroom {b_idx+1}",
                    "target_area": b_size,
                    "required": True,
                    "priority": "high",
                    "floor_preference": "auto",
                    "assigned_floor_index": 0,
                    "is_stair": False
                })
                total_demanded_area += b_size
                mandatory_demanded_area += b_size

        # 3. Study / Home Office convenience requirement
        if requirements.study_office_requirement and "study_office" not in req_room_types:
            s_size = baseline_sizes.get("study_office", 10.0)
            allocated_rooms.append({
                "req_id": "REQ_STUDY_AUTO",
                "type": "study_office",
                "name": "Study / Home Office",
                "target_area": s_size,
                "required": True,
                "priority": "medium",
                "floor_preference": "auto",
                "assigned_floor_index": 0,
                "is_stair": False
            })
            total_demanded_area += s_size
            mandatory_demanded_area += s_size

        # 4. Storage requirement
        if requirements.storage_requirement and "store_room" not in req_room_types:
            st_size = baseline_sizes.get("store_room", 4.0)
            allocated_rooms.append({
                "req_id": "REQ_STORE_AUTO",
                "type": "store_room",
                "name": "Store Room",
                "target_area": st_size,
                "required": False,
                "priority": "low",
                "floor_preference": "auto",
                "assigned_floor_index": 0,
                "is_stair": False
            })
            total_demanded_area += st_size

        # 5. Laundry / utility requirement
        if requirements.laundry_utility_requirement and "laundry" not in req_room_types and "utility_room" not in req_room_types:
            l_size = baseline_sizes.get("laundry", 4.0)
            allocated_rooms.append({
                "req_id": "REQ_LAUNDRY_AUTO",
                "type": "laundry",
                "name": "Laundry / Utility",
                "target_area": l_size,
                "required": False,
                "priority": "low",
                "floor_preference": "auto",
                "assigned_floor_index": 0,
                "is_stair": False
            })
            total_demanded_area += l_size

        # 6. Balcony requirement
        if requirements.balcony_requirement and storey_count > 1 and "balcony" not in req_room_types:
            bal_size = baseline_sizes.get("balcony", 6.0)
            allocated_rooms.append({
                "req_id": "REQ_BALCONY_AUTO",
                "type": "balcony",
                "name": "Balcony",
                "target_area": bal_size,
                "required": False,
                "priority": "low",
                "floor_preference": "1",
                "assigned_floor_index": 1,
                "is_stair": False
            })
            total_demanded_area += bal_size

        # Mandatory Total Capacity Verification (with Adaptive Proportional Scaling)
        total_mandatory_with_stairs = mandatory_demanded_area + (stair_reservation_per_floor * storey_count)
        if total_mandatory_with_stairs > total_building_capacity:
            avail_net_capacity = max(15.0, total_building_capacity - (stair_reservation_per_floor * storey_count))
            scale_ratio = avail_net_capacity / max(1.0, mandatory_demanded_area)
            if allow_adaptive_scaling and scale_ratio >= 0.35:
                # Adaptively scale down requested room targets to fit verified buildable capacity
                for r in allocated_rooms:
                    r["target_area"] = round(r["target_area"] * scale_ratio, 2)
                mandatory_demanded_area = sum(r["target_area"] for r in allocated_rooms if r.get("required"))
                total_demanded_area = sum(r["target_area"] for r in allocated_rooms)
                total_mandatory_with_stairs = mandatory_demanded_area + (stair_reservation_per_floor * storey_count)
            else:
                return {
                    "feasible": False,
                    "infeasibility_reason": "insufficient_buildable_area",
                    "details": (
                        f"Mandatory room area ({mandatory_demanded_area:.1f} m² + {stair_reservation_per_floor * storey_count:.1f} m² stairs = "
                        f"{total_mandatory_with_stairs:.1f} m²) exceeds total usable building capacity ({total_building_capacity:.1f} m² across {storey_count} floors)."
                    ),
                    "total_demanded_area": round(total_demanded_area, 2),
                    "total_capacity": round(total_building_capacity, 2),
                    "floors": []
                }

        # Client Preferred Ground Coverage / Building Area Check
        if requirements.preferred_total_building_area and requirements.preferred_total_building_area > 0:
            if mandatory_demanded_area > requirements.preferred_total_building_area:
                return {
                    "feasible": False,
                    "infeasibility_reason": "exceeds_client_preferred_area",
                    "details": (
                        f"Mandatory room programme ({mandatory_demanded_area:.1f} m²) exceeds client's specified "
                        f"preferred total building area constraint ({requirements.preferred_total_building_area:.1f} m²)."
                    ),
                    "total_demanded_area": round(total_demanded_area, 2),
                    "total_capacity": round(total_building_capacity, 2),
                    "floors": []
                }

        # Setup Floor Structures (supports 1 to 15+ storeys)
        floor_names = ["Ground Floor", "1st Floor", "2nd Floor", "3rd Floor"]
        floor_allocations: List[Dict[str, Any]] = [
            {
                "floor_index": idx,
                "name": floor_names[idx] if idx < len(floor_names) else f"{idx}th Floor",
                "available_area": round(buildable_area, 2),
                "allocated_area": 0.0,
                "rooms": []
            }
            for idx in range(storey_count)
        ]

        # Multi-storey Staircase Reservation + Automatic Upper Hall / Landing Lobby per Upper Floor
        if storey_count > 1:
            for fl in range(storey_count):
                stair_entry = {
                    "req_id": f"STAIR_F{fl}",
                    "type": "staircase",
                    "name": "Staircase Core",
                    "target_area": stair_size,
                    "required": True,
                    "priority": "high",
                    "floor_preference": str(fl),
                    "assigned_floor_index": fl,
                    "is_stair": True
                }
                floor_allocations[fl]["rooms"].append(stair_entry)
                floor_allocations[fl]["allocated_area"] += stair_size

                # Real Architect Rule: Every upper floor needs a central Upper Hall / Landing off the Staircase Core
                # unless the user already placed a Living / Family Area on that upper floor!
                if fl >= 1:
                    has_upper_hall = any(
                        r["type"] in ("living_room", "family_living_area") and str(r.get("floor_preference")) == str(fl)
                        for r in allocated_rooms
                    )
                    if not has_upper_hall:
                        hall_sz = 7.0
                        floor_allocations[fl]["rooms"].append({
                            "req_id": f"AUTO_UPPER_HALL_F{fl}",
                            "type": "family_living_area",
                            "name": "Upper Hall / Lobby",
                            "target_area": hall_sz,
                            "required": True,
                            "priority": "high",
                            "floor_preference": str(fl),
                            "assigned_floor_index": fl,
                            "is_stair": False,
                        })
                        floor_allocations[fl]["allocated_area"] += hall_sz

        # Sorting: Process strictly ground-pinned spaces (Verandah, Garage, Living, Kitchen) FIRST so they never overflow to Floor 1!
        strictly_ground = {"verandah", "porch", "garage_parking", "kitchen", "living_room", "dining_area"}
        def sort_key(r):
            is_att_bath = "attached" in r.get("type", "").lower() or bool(r.get("attached_to_room_id"))
            is_ground_pinned = r.get("type", "").lower() in strictly_ground
            pref = str(r.get("floor_preference", "auto")).lower()
            is_explicit = pref in ("ground", "first", "second", "third", "0", "1", "2", "3")
            return (1 if is_att_bath else 0, 0 if is_ground_pinned else 1, 0 if is_explicit else 1, 0 if r.get("required") else 1)

        rooms_to_assign = sorted(allocated_rooms, key=sort_key)

        ground_types = {"verandah", "porch", "living_room", "kitchen", "pantry", "dining_area", "garage_parking", "utility_room", "common_bathroom"}
        upper_types = {"master_bedroom", "bedroom", "study_office", "balcony", "family_living_area"}

        # Assign Rooms to Floors
        for room in rooms_to_assign:
            pref = str(room["floor_preference"]).lower()
            target_fl: Optional[int] = None

            # 0. If attached bathroom, strictly bind to parent bedroom's floor
            if "attached" in room["type"].lower() or room.get("attached_to_room_id"):
                parent_id = room.get("attached_to_room_id")
                parent_room = None
                if parent_id:
                    parent_room = next((r for r in allocated_rooms if r.get("req_id") == parent_id), None)
                if not parent_room:
                    parent_room = next((r for r in allocated_rooms if "master" in r.get("type", "").lower() and r.get("assigned_floor_index") is not None), None)
                if not parent_room:
                    parent_room = next((r for r in allocated_rooms if "bed" in r.get("type", "").lower() and r.get("assigned_floor_index") is not None), None)
                if parent_room and parent_room.get("assigned_floor_index") is not None:
                    target_fl = parent_room["assigned_floor_index"]

            # 1. Parse floor preference if not already bound to parent
            if target_fl is None:
                if pref in ("ground", "0"):
                    target_fl = 0
                elif pref in ("first", "1") and storey_count > 1:
                    target_fl = 1
                elif pref in ("second", "2") and storey_count > 2:
                    target_fl = 2
                elif pref in ("third", "3") and storey_count > 3:
                    target_fl = 3
                elif pref.isdigit() and 0 <= int(pref) < storey_count:
                    target_fl = int(pref)
                elif pref not in ("auto", "any"):
                    # Invalid explicit floor preference
                    return {
                        "feasible": False,
                        "infeasibility_reason": "invalid_floor_preference",
                        "details": f"Room '{room['name']}' requested floor '{pref}', which exceeds project storey count of {storey_count}.",
                        "total_demanded_area": round(total_demanded_area, 2),
                        "total_capacity": round(total_building_capacity, 2),
                        "floors": []
                    }

            # 2. Check explicit target floor capacity including the room being placed
            if target_fl is not None:
                current_fl_area = floor_allocations[target_fl]["allocated_area"]
                # Never push Verandah or Car Garage onto an upper floor!
                if target_fl == 0 and room["type"] in ("verandah", "porch", "garage_parking"):
                    assigned_fl = 0
                elif current_fl_area + room["target_area"] > usable_floor_area:
                    # Check if another floor has available capacity
                    other_fl = next((f for f in range(storey_count) if f != target_fl and floor_allocations[f]["allocated_area"] + room["target_area"] <= usable_floor_area), None)
                    if other_fl is not None:
                        assigned_fl = other_fl
                    else:
                        if allow_adaptive_scaling:
                            best_fl = min(range(storey_count), key=lambda i: floor_allocations[i]["allocated_area"])
                            rem_cap = max(2.5, usable_floor_area - floor_allocations[best_fl]["allocated_area"])
                            room["target_area"] = round(min(room["target_area"], rem_cap), 2)
                            assigned_fl = best_fl
                        else:
                            return {
                                "feasible": False,
                                "infeasibility_reason": "floor_capacity_overflow",
                                "details": f"Target floor {target_fl} capacity ({usable_floor_area:.1f} m²) exceeded by room '{room['name']}'.",
                                "total_demanded_area": round(total_demanded_area, 2),
                                "total_capacity": round(total_building_capacity, 2),
                                "floors": []
                            }
                else:
                    assigned_fl = target_fl
            else:
                # 3. Dynamic distribution for 'auto' / 'any'
                candidate_floors = list(range(storey_count))
                if room["type"] in ground_types:
                    preferred_order = [0] + [f for f in range(1, storey_count)]
                elif room["type"] in upper_types and storey_count > 1:
                    preferred_order = [f for f in range(1, storey_count)] + [0]
                else:
                    preferred_order = sorted(candidate_floors, key=lambda i: floor_allocations[i]["allocated_area"])

                assigned_fl = None
                for fl_idx in preferred_order:
                    if floor_allocations[fl_idx]["allocated_area"] + room["target_area"] <= usable_floor_area:
                        assigned_fl = fl_idx
                        break

                if assigned_fl is None:
                    if allow_adaptive_scaling:
                        best_fl = min(range(storey_count), key=lambda i: floor_allocations[i]["allocated_area"])
                        rem = max(2.5, usable_floor_area - floor_allocations[best_fl]["allocated_area"])
                        room["target_area"] = round(min(room["target_area"], rem), 2)
                        assigned_fl = best_fl
                    else:
                        return {
                            "feasible": False,
                            "infeasibility_reason": "building_capacity_overflow",
                            "details": f"All {storey_count} floors are at maximum capacity ({usable_floor_area:.1f} m² per floor). Could not place '{room['name']}'.",
                            "total_demanded_area": round(total_demanded_area, 2),
                            "total_capacity": round(total_building_capacity, 2),
                            "floors": []
                        }

            room["assigned_floor_index"] = assigned_fl
            floor_allocations[assigned_fl]["rooms"].append(room)
            floor_allocations[assigned_fl]["allocated_area"] += room["target_area"]

        # Step C: Auto-replicate typical residential floor layout for any upper floor (2nd..10th+)
        # that has no user-assigned habitable rooms yet, so every storey is complete & customizable!
        for fl_idx in range(1, storey_count):
            fl_rooms = floor_allocations[fl_idx]["rooms"]
            has_habitable = any(not r.get("is_stair") and r.get("type") != "family_living_area" for r in fl_rooms)
            if not has_habitable:
                rep_specs = [
                    ("bedroom", f"Floor {fl_idx} Bedroom 1", 13.0, True),
                    ("bedroom", f"Floor {fl_idx} Bedroom 2", 12.0, True),
                    ("common_bathroom", f"Floor {fl_idx} Common Bath", 3.5, True),
                    ("balcony", f"Floor {fl_idx} Open Balcony", 6.0, False),
                ]
                for r_idx, (rtype, rname, rarea, reqd) in enumerate(rep_specs):
                    if floor_allocations[fl_idx]["allocated_area"] + rarea <= usable_floor_area:
                        fl_rooms.append({
                            "req_id": f"AUTO_REP_F{fl_idx}_{r_idx}",
                            "type": rtype,
                            "name": rname,
                            "target_area": rarea,
                            "required": reqd,
                            "priority": "medium",
                            "floor_preference": str(fl_idx),
                            "assigned_floor_index": fl_idx,
                            "is_stair": False,
                        })
                        floor_allocations[fl_idx]["allocated_area"] += rarea

        for fl in floor_allocations:
            fl["allocated_area"] = round(fl["allocated_area"], 2)

        return {
            "feasible": True,
            "provider": self.provider_name,
            "model_version": self.model_version,
            "total_demanded_area": round(total_demanded_area, 2),
            "total_capacity": round(total_building_capacity, 2),
            "floors": floor_allocations
        }
