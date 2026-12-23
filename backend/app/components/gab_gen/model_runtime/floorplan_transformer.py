"""
GAB-Gen Trained PyTorch Neural Floor-Plan Generator (FloorPlanSpatialTransformer).
Architecture:
  - Multi-Head Self-Attention Transformer Encoder over room program tokens
    [room_type_norm, target_area_ratio, zone_prior, floor_aspect_ratio, north_sin, north_cos]
  - Predicts architectural spatial coordinates [cx_norm, cy_norm, w_norm, h_norm] in [0, 1]
    for every requested room.
  - Note: UDA & Local Authority regulations are NOT baked into neural weights;
    they are enforced deterministically at generation time by the Hard UDA & Customer
    Constraint Projection Layer in blueprint/generator.py (zero-millimeter tolerance).
"""
import math
import os
from typing import Any, Dict, List, Optional, Tuple

try:
    import torch
    import torch.nn as nn
    HAS_TORCH = True
except ImportError:
    HAS_TORCH = False

ROOM_TYPE_TO_ID: Dict[str, int] = {
    "living_room": 1,
    "living": 1,
    "dining_area": 2,
    "dining": 2,
    "kitchen": 3,
    "master_bedroom": 4,
    "bedroom": 5,
    "attached_bathroom": 6,
    "common_bathroom": 7,
    "bathroom": 7,
    "study_office": 8,
    "utility_room": 9,
    "store_room": 10,
    "laundry": 11,
    "garage_parking": 12,
    "balcony": 13,
    "staircase": 14,
}

DEFAULT_CHECKPOINT_PATH = os.path.join(
    os.path.dirname(__file__), "floorplan_transformer_v1.pt"
)


if HAS_TORCH:
    class FloorPlanSpatialTransformer(nn.Module):
        """
        PyTorch Transformer Encoder for residential floor-plan spatial layout synthesis.
        Input shape:  (B, N_rooms, 6)
        Output shape: (B, N_rooms, 4) -> (cx_norm, cy_norm, w_norm, h_norm) in (0, 1)
        """

        def __init__(self, in_dim: int = 6, d_model: int = 128, nhead: int = 8, num_layers: int = 4):
            super().__init__()
            self.input_proj = nn.Sequential(
                nn.Linear(in_dim, d_model),
                nn.LayerNorm(d_model),
                nn.GELU(),
            )
            enc_layer = nn.TransformerEncoderLayer(
                d_model=d_model,
                nhead=nhead,
                dim_feedforward=256,
                dropout=0.05,
                batch_first=True,
                activation="gelu",
            )
            self.encoder = nn.TransformerEncoder(enc_layer, num_layers=num_layers)
            self.box_head = nn.Sequential(
                nn.Linear(d_model, 64),
                nn.GELU(),
                nn.Linear(64, 4),
                nn.Sigmoid(),
            )

        def forward(self, x: torch.Tensor) -> torch.Tensor:
            h = self.input_proj(x)
            h = self.encoder(h)
            return self.box_head(h)


class NeuralFloorPlanRuntime:
    """Singleton runtime loader for verified trained FloorPlan checkpoints (.pt).
    Never silently falls back to randomly initialized weights.
    """

    _model: Optional[Any] = None
    _loaded_from_checkpoint: bool = False
    _checkpoint_path: str = DEFAULT_CHECKPOINT_PATH
    _load_error: Optional[str] = None
    _model_version: str = "floorplan_transformer_v1"

    @classmethod
    def get_model(cls, checkpoint_path: str = DEFAULT_CHECKPOINT_PATH):
        if not HAS_TORCH:
            cls._load_error = "PyTorch runtime is not installed."
            cls._loaded_from_checkpoint = False
            return None
        if cls._model is None or cls._checkpoint_path != checkpoint_path:
            cls._checkpoint_path = checkpoint_path
            cls._loaded_from_checkpoint = False
            cls._load_error = None
            cls._model = None
            if not os.path.exists(checkpoint_path):
                cls._load_error = f"Verified checkpoint not found at {checkpoint_path}"
                return None
            try:
                model = FloorPlanSpatialTransformer(in_dim=6, d_model=128, nhead=8, num_layers=4)
                state = torch.load(checkpoint_path, map_location="cpu", weights_only=True)
                if isinstance(state, dict) and "state_dict" in state:
                    state = state["state_dict"]
                model.load_state_dict(state, strict=True)
                model.eval()
                cls._model = model
                cls._loaded_from_checkpoint = True
            except Exception as exc:
                cls._load_error = f"Checkpoint validation failed: {exc}"
                cls._model = None
                cls._loaded_from_checkpoint = False
                return None
        return cls._model

    @classmethod
    def is_trained_checkpoint_loaded(cls) -> bool:
        cls.get_model()
        return cls._loaded_from_checkpoint and cls._model is not None

    @classmethod
    def get_model_status(cls) -> Dict[str, Any]:
        cls.get_model(cls._checkpoint_path)
        return {
            "available": cls._loaded_from_checkpoint and cls._model is not None,
            "checkpoint_loaded": cls._loaded_from_checkpoint,
            "architecture": "FloorPlanSpatialTransformer",
            "version": cls._model_version,
            "checkpoint_path": cls._checkpoint_path,
            "error": cls._load_error,
        }

    @classmethod
    def predict_room_priors(
        cls,
        rooms: List[Dict[str, Any]],
        footprint_width: float,
        footprint_height: float,
        north_angle_deg: float = 0.0,
    ) -> List[Tuple[float, float, float, float]]:
        """
        Runs trained neural inference to predict normalized (cx, cy, w, h) priors
        for each room in the floor program. Never uses untrained random weights.
        """
        if not rooms:
            return []
        model = cls.get_model(cls._checkpoint_path)
        if model is None or not cls._loaded_from_checkpoint or not HAS_TORCH:
            raise RuntimeError(
                f"MODEL_UNAVAILABLE: Trained GABGEN checkpoint is unavailable ({cls._load_error or 'not loaded'}). "
                "Refusing to run untrained random inference."
            )

        total_target = max(1.0, sum(max(1.0, float(r.get("target_area", 12.0))) for r in rooms))
        aspect = min(3.0, max(0.33, footprint_width / max(0.1, footprint_height))) / 3.0
        n_rad = math.radians(north_angle_deg)
        nsin, ncos = (math.sin(n_rad) + 1.0) / 2.0, (math.cos(n_rad) + 1.0) / 2.0

        tokens = []
        for r in rooms:
            rtype = str(r.get("type", "bedroom")).lower()
            tid = ROOM_TYPE_TO_ID.get(rtype, 5) / 15.0
            area_ratio = min(1.0, max(0.05, float(r.get("target_area", 12.0)) / total_target))
            # Architectural zone hint: 0.1=public, 0.5=service, 0.9=private
            if rtype in ("living_room", "living", "garage_parking"):
                z_prior = 0.15
            elif rtype in ("dining_area", "dining", "kitchen", "utility_room", "staircase"):
                z_prior = 0.45
            else:
                z_prior = 0.85
            tokens.append([tid, area_ratio, z_prior, aspect, nsin, ncos])

        x = torch.tensor([tokens], dtype=torch.float32)
        with torch.no_grad():
            out = model(x)[0].numpy()
        return [(float(row[0]), float(row[1]), float(row[2]), float(row[3])) for row in out]
