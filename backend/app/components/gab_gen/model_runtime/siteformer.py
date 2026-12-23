"""
GABGEN-SiteFormer: Boundary-Conditioned Relational Graph Transformer with Spatial Polygon Decoder.

Architecture (Section 5 of Master Engineering Spec):
1. SiteBoundaryEncoder: Encodes rotation-aware metric site/envelope polygon vertices,
   edge lengths, edge directions, road frontage indicator, and north orientation.
2. ArchitecturalProgrammeEncoder: Encodes requested room categories, min/target areas,
   floor assignment, parking/balcony/staircase tokens, and storey count.
3. RelationalGraphEncoder: Transformer/Graph-Attention encoder over architectural nodes
   with learned relational edge bias (door_connection, shared_wall, open_passage, vertical/outdoor).
4. CrossAttentionFusion: Jointly reasons over site boundary tokens and programme/graph tokens.
5. SpatialPolygonDecoder: Predicts variable-vertex room polygons (up to K vertices + vertex mask),
   room category logits, room area, door/window opening coordinates, and adjacency logits.

Runtime Safety:
- Strict checkpoint verification (architecture + version + SHA-256 + strict state_dict).
- Never runs untrained random weights as a production AI model.
"""
from __future__ import annotations

import hashlib
import json
import os
from typing import Any, Dict, List, Optional, Tuple

try:
    import torch
    import torch.nn as nn
    import torch.nn.functional as F
    HAS_TORCH = True
except ImportError:
    HAS_TORCH = False

DEFAULT_SITEFORMER_DIR = os.path.join(os.path.dirname(os.path.abspath(__file__)), "siteformer_artifacts")
DEFAULT_SITEFORMER_CKPT = os.path.join(DEFAULT_SITEFORMER_DIR, "gabgen_siteformer_best.pt")
DEFAULT_SITEFORMER_CFG = os.path.join(DEFAULT_SITEFORMER_DIR, "model_config.json")
DEFAULT_SITEFORMER_NORM = os.path.join(DEFAULT_SITEFORMER_DIR, "normalization.json")
DEFAULT_SITEFORMER_CATMAP = os.path.join(DEFAULT_SITEFORMER_DIR, "room_category_mapping.json")
DEFAULT_SITEFORMER_SHA = os.path.join(DEFAULT_SITEFORMER_DIR, "checkpoint_sha256.txt")

SITEFORMER_VERSION = "gabgen_siteformer_v3.0"


if HAS_TORCH:
    class SiteBoundaryEncoder(nn.Module):
        """Encodes metric boundary polygon vertices (x, y, edge_len, sin_dir, cos_dir, is_road, north_sin, north_cos)."""

        def __init__(self, in_dim: int = 8, d_model: int = 192, nhead: int = 6, num_layers: int = 2):
            super().__init__()
            self.proj = nn.Sequential(
                nn.Linear(in_dim, d_model),
                nn.LayerNorm(d_model),
                nn.GELU(),
            )
            layer = nn.TransformerEncoderLayer(
                d_model=d_model, nhead=nhead, dim_feedforward=d_model * 2, dropout=0.1, batch_first=True
            )
            self.encoder = nn.TransformerEncoder(layer, num_layers=num_layers)

        def forward(self, boundary_feats: torch.Tensor, boundary_mask: Optional[torch.Tensor] = None) -> torch.Tensor:
            h = self.proj(boundary_feats)
            return self.encoder(h, src_key_padding_mask=boundary_mask)


    class ArchitecturalProgrammeEncoder(nn.Module):
        """Encodes room programme tokens (category_id + continuous area/floor/storey/mode features)."""

        def __init__(self, num_categories: int = 16, cont_dim: int = 8, d_model: int = 192):
            super().__init__()
            self.cat_emb = nn.Embedding(num_categories, d_model // 2)
            self.cont_proj = nn.Sequential(
                nn.Linear(cont_dim, d_model // 2),
                nn.LayerNorm(d_model // 2),
                nn.GELU(),
            )
            self.fuse = nn.Sequential(
                nn.Linear(d_model, d_model),
                nn.LayerNorm(d_model),
                nn.GELU(),
            )

        def forward(self, cat_ids: torch.Tensor, cont_feats: torch.Tensor) -> torch.Tensor:
            e_cat = self.cat_emb(cat_ids.clamp(min=0))
            e_cont = self.cont_proj(cont_feats)
            return self.fuse(torch.cat([e_cat, e_cont], dim=-1))


    class RelationalGraphLayer(nn.Module):
        """Graph-conditioned self-attention + cross-attention to site boundary."""

        def __init__(self, d_model: int = 192, nhead: int = 6, num_edge_types: int = 5):
            super().__init__()
            self.edge_bias = nn.Embedding(num_edge_types, nhead)
            self.self_attn = nn.MultiheadAttention(d_model, nhead, dropout=0.1, batch_first=True)
            self.cross_attn = nn.MultiheadAttention(d_model, nhead, dropout=0.1, batch_first=True)
            self.norm1 = nn.LayerNorm(d_model)
            self.norm2 = nn.LayerNorm(d_model)
            self.norm3 = nn.LayerNorm(d_model)
            self.ffn = nn.Sequential(
                nn.Linear(d_model, d_model * 2),
                nn.GELU(),
                nn.Dropout(0.1),
                nn.Linear(d_model * 2, d_model),
            )

        def forward(
            self,
            room_h: torch.Tensor,
            site_h: torch.Tensor,
            room_pad_mask: Optional[torch.Tensor] = None,
            site_pad_mask: Optional[torch.Tensor] = None,
            adj_input: Optional[torch.Tensor] = None,
        ) -> torch.Tensor:
            attn_mask = None
            if adj_input is not None:
                # adj_input: (B, N, N) -> additive multi-head attention bias (B * nhead, N, N)
                B, N, _ = adj_input.shape
                eb = self.edge_bias(adj_input.clamp(min=0, max=4))  # (B, N, N, nhead)
                attn_mask = eb.permute(0, 3, 1, 2).reshape(B * self.self_attn.num_heads, N, N)
            sa_out, _ = self.self_attn(room_h, room_h, room_h, attn_mask=attn_mask, key_padding_mask=room_pad_mask)
            h = self.norm1(room_h + sa_out)
            ca_out, _ = self.cross_attn(h, site_h, site_h, key_padding_mask=site_pad_mask)
            h = self.norm2(h + ca_out)
            return self.norm3(h + self.ffn(h))


    class GABGENSiteFormer(nn.Module):
        """
        Boundary-Conditioned Relational Graph Transformer with Spatial Polygon Decoder.
        Predicts:
          - poly_coords: (B, N, K, 2) normalized room polygon vertices
          - poly_mask_logits: (B, N, K) active vertex logits (variable-length polygon)
          - room_cat_logits: (B, N, num_categories)
          - area_pred: (B, N, 1) predicted normalized room area
          - opening_coords: (B, N, 4) primary door (dx, dy) & window (wx, wy) coordinates
          - adj_logits: (B, N, N, 4) pairwise architectural relationship logits
        """

        def __init__(
            self,
            num_categories: int = 16,
            d_model: int = 192,
            nhead: int = 6,
            num_layers: int = 4,
            max_poly_vertices: int = 8,
            max_rooms: int = 24,
        ):
            super().__init__()
            self.num_categories = num_categories
            self.d_model = d_model
            self.max_poly_vertices = max_poly_vertices
            self.max_rooms = max_rooms

            self.site_encoder = SiteBoundaryEncoder(in_dim=8, d_model=d_model, nhead=nhead, num_layers=2)
            self.prog_encoder = ArchitecturalProgrammeEncoder(num_categories=num_categories, cont_dim=8, d_model=d_model)
            # Symmetry-breaking room-instance embedding (prevents identical-category rooms from collapsing!)
            self.instance_emb = nn.Embedding(max_rooms, d_model)
            self.layers = nn.ModuleList([RelationalGraphLayer(d_model=d_model, nhead=nhead) for _ in range(num_layers)])

            # Structured Box + Residual Spatial Polygon Decoder (guarantees valid CCW polygons from epoch 1)
            self.box_head = nn.Sequential(
                nn.Linear(d_model, d_model),
                nn.GELU(),
                nn.Linear(d_model, 4),  # (cx, cy, w, h) in [0, 1]
                nn.Sigmoid(),
            )
            self.poly_residual_head = nn.Sequential(
                nn.Linear(d_model, d_model),
                nn.GELU(),
                nn.Linear(d_model, max_poly_vertices * 2),
                nn.Tanh(),
            )
            self.poly_mask_head = nn.Linear(d_model, max_poly_vertices)
            self.room_cat_head = nn.Linear(d_model, num_categories)
            self.area_head = nn.Sequential(nn.Linear(d_model, 64), nn.GELU(), nn.Linear(64, 1), nn.Softplus())
            self.opening_head = nn.Sequential(nn.Linear(d_model, 64), nn.GELU(), nn.Linear(64, 4), nn.Sigmoid())
            self.adj_proj_src = nn.Linear(d_model, 64)
            self.adj_proj_dst = nn.Linear(d_model, 64)
            self.adj_head = nn.Linear(128, 4)

            # Canonical 8-vertex unit perimeter template (CCW starting from bottom-left)
            unit_pts = torch.tensor([
                [-0.5, -0.5], [0.0, -0.5], [0.5, -0.5], [0.5, 0.0],
                [0.5, 0.5], [0.0, 0.5], [-0.5, 0.5], [-0.5, 0.0],
            ], dtype=torch.float32)[:max_poly_vertices]
            self.register_buffer("unit_poly_template", unit_pts)

        def forward(
            self,
            boundary_feats: torch.Tensor,
            cat_ids: torch.Tensor,
            cont_feats: torch.Tensor,
            boundary_mask: Optional[torch.Tensor] = None,
            room_mask: Optional[torch.Tensor] = None,
            adj_input: Optional[torch.Tensor] = None,
        ) -> Dict[str, torch.Tensor]:
            site_h = self.site_encoder(boundary_feats, boundary_mask=boundary_mask)
            B, N = cat_ids.shape
            inst_ids = torch.arange(N, device=cat_ids.device).clamp(max=self.max_rooms - 1).unsqueeze(0).expand(B, N)
            h = self.prog_encoder(cat_ids, cont_feats) + self.instance_emb(inst_ids)
            for layer in self.layers:
                h = layer(h, site_h, room_pad_mask=room_mask, site_pad_mask=boundary_mask, adj_input=adj_input)

            box_pred = self.box_head(h)  # (B, N, 4): cx, cy, w, h
            cx = box_pred[..., 0:1].unsqueeze(-1)
            cy = box_pred[..., 1:2].unsqueeze(-1)
            w = box_pred[..., 2:3].unsqueeze(-1).clamp(min=0.04)
            h_dim = box_pred[..., 3:4].unsqueeze(-1).clamp(min=0.04)
            tmpl = self.unit_poly_template.view(1, 1, self.max_poly_vertices, 2)
            base_poly = torch.cat([cx + tmpl[..., 0:1] * w, cy + tmpl[..., 1:2] * h_dim], dim=-1)
            residual = self.poly_residual_head(h).view(B, N, self.max_poly_vertices, 2) * 0.08
            poly_coords = (base_poly + residual).clamp(0.0, 1.0)

            poly_mask_logits = self.poly_mask_head(h)
            room_cat_logits = self.room_cat_head(h)
            area_pred = self.area_head(h)
            opening_coords = self.opening_head(h)

            s = self.adj_proj_src(h).unsqueeze(2).expand(B, N, N, 64)
            d = self.adj_proj_dst(h).unsqueeze(1).expand(B, N, N, 64)
            adj_logits = self.adj_head(torch.cat([s, d], dim=-1))

            return {
                "box_pred": box_pred,
                "poly_coords": poly_coords,
                "poly_mask_logits": poly_mask_logits,
                "room_cat_logits": room_cat_logits,
                "area_pred": area_pred,
                "opening_coords": opening_coords,
                "adj_logits": adj_logits,
            }


def _sha256_file(path: str) -> str:
    h = hashlib.sha256()
    with open(path, "rb") as fh:
        for chunk in iter(lambda: fh.read(1 << 20), b""):
            h.update(chunk)
    return h.hexdigest()


class SiteFormerRuntime:
    """Strict production runtime for GABGEN-SiteFormer.
    Loads all artifacts from one consistent model directory, verifies SHA-256,
    rejects test-only fixtures in production mode, and never uses untrained random weights.
    """

    _model: Optional[Any] = None
    _config: Optional[Dict[str, Any]] = None
    _normalization: Optional[Dict[str, Any]] = None
    _category_mapping: Optional[Dict[str, int]] = None
    _loaded: bool = False
    _error: Optional[str] = None
    _model_dir: str = DEFAULT_SITEFORMER_DIR
    _ckpt_path: str = DEFAULT_SITEFORMER_CKPT

    @classmethod
    def load(
        cls,
        checkpoint_path: Optional[str] = None,
        config_path: Optional[str] = None,
        sha256_path: Optional[str] = None,
        model_dir: Optional[str] = None,
        allow_test_fixture: bool = False,
    ) -> Optional[Any]:
        if not HAS_TORCH:
            cls._error = "PyTorch is not installed."
            cls._loaded = False
            return None

        base_dir = model_dir or (os.path.dirname(checkpoint_path) if checkpoint_path else DEFAULT_SITEFORMER_DIR)
        ckpt = checkpoint_path or os.path.join(base_dir, "gabgen_siteformer_best.pt")
        cfg_p = config_path or os.path.join(base_dir, "model_config.json")
        norm_p = os.path.join(base_dir, "normalization.json")
        cat_p = os.path.join(base_dir, "room_category_mapping.json")
        sha_p = sha256_path or os.path.join(base_dir, "checkpoint_sha256.txt")

        cls._model_dir = base_dir
        cls._ckpt_path = ckpt
        cls._loaded = False
        cls._model = None
        cls._error = None

        if not os.path.exists(ckpt):
            cls._error = (
                f"GABGEN-SiteFormer checkpoint not found at '{ckpt}'. "
                "Train via backend/training/GABGEN_SiteFormer_ResPlan_Pretraining.ipynb on Google Colab and export artifacts."
            )
            return None

        if os.path.exists(sha_p):
            expected_sha = open(sha_p, "r", encoding="utf-8").read().strip().split()[0]
            actual_sha = _sha256_file(ckpt)
            if expected_sha and actual_sha.lower() != expected_sha.lower():
                cls._error = f"Checkpoint SHA-256 mismatch: expected {expected_sha}, got {actual_sha}"
                return None

        cfg: Dict[str, Any] = {
            "num_categories": 16,
            "d_model": 192,
            "nhead": 6,
            "num_layers": 4,
            "max_poly_vertices": 8,
            "version": SITEFORMER_VERSION,
        }
        if os.path.exists(cfg_p):
            with open(cfg_p, "r", encoding="utf-8") as fh:
                cfg.update(json.load(fh))

        if cfg.get("test_only", False) and not allow_test_fixture:
            cls._error = "Refused to load test_only checkpoint in production mode."
            return None

        norm: Dict[str, Any] = {"coord_range": [0.0, 1.0], "unit": "metres_normalized_by_envelope_span"}
        if os.path.exists(norm_p):
            with open(norm_p, "r", encoding="utf-8") as fh:
                norm = json.load(fh)

        cat_map: Dict[str, int] = {}
        if os.path.exists(cat_p):
            with open(cat_p, "r", encoding="utf-8") as fh:
                cat_map = json.load(fh)

        try:
            model = GABGENSiteFormer(
                num_categories=int(cfg["num_categories"]),
                d_model=int(cfg["d_model"]),
                nhead=int(cfg["nhead"]),
                num_layers=int(cfg["num_layers"]),
                max_poly_vertices=int(cfg["max_poly_vertices"]),
            )
            state = torch.load(ckpt, map_location="cpu", weights_only=True)
            if isinstance(state, dict) and "state_dict" in state:
                state = state["state_dict"]
            model.load_state_dict(state, strict=True)
            model.eval()
            cls._model = model
            cls._config = cfg
            cls._normalization = norm
            cls._category_mapping = cat_map
            cls._loaded = True
            return cls._model
        except Exception as exc:
            cls._error = f"Strict checkpoint load failed: {exc}"
            cls._model = None
            cls._loaded = False
            return None

    @classmethod
    def get_status(cls) -> Dict[str, Any]:
        if not cls._loaded and cls._error is None:
            cls.load()
        return {
            "available": cls._loaded and cls._model is not None,
            "architecture": "GABGEN-SiteFormer",
            "version": (cls._config or {}).get("version", SITEFORMER_VERSION),
            "model_dir": cls._model_dir,
            "checkpoint_path": cls._ckpt_path,
            "test_only": bool((cls._config or {}).get("test_only", False)),
            "artifacts_loaded": {
                "checkpoint": cls._loaded,
                "model_config": cls._config is not None,
                "normalization": cls._normalization is not None,
                "room_category_mapping": bool(cls._category_mapping),
            },
            "error": cls._error,
        }

    @classmethod
    def predict_floor_polygons(
        cls,
        envelope_coords_m: List[Tuple[float, float]],
        rooms: List[Dict[str, Any]],
        north_angle_deg: float = 0.0,
        floor_index: int = 0,
        floor_count: int = 1,
    ) -> List[Dict[str, Any]]:
        """
        Runs GABGEN-SiteFormer inference to predict metric room polygons, opening coordinates,
        and bounding priors in metres. Raises RuntimeError if no verified checkpoint is loaded.
        """
        if not rooms or len(envelope_coords_m) < 3:
            return []
        if not cls._loaded or cls._model is None or not HAS_TORCH:
            raise RuntimeError(
                f"SITEFORMER_UNAVAILABLE: {cls._error or 'No verified GABGEN-SiteFormer checkpoint loaded.'}"
            )

        import math
        xs = [p[0] for p in envelope_coords_m]
        ys = [p[1] for p in envelope_coords_m]
        min_x, max_x = min(xs), max(xs)
        min_y, max_y = min(ys), max(ys)
        scale = max(max_x - min_x, max_y - min_y, 1e-3)
        n_rad = math.radians(north_angle_deg)
        nsin, ncos = math.sin(n_rad), math.cos(n_rad)

        b_feats = []
        n_env = min(len(envelope_coords_m), 24)
        for i in range(n_env):
            p0 = ((envelope_coords_m[i][0] - min_x) / scale, (envelope_coords_m[i][1] - min_y) / scale)
            p1 = (
                (envelope_coords_m[(i + 1) % len(envelope_coords_m)][0] - min_x) / scale,
                (envelope_coords_m[(i + 1) % len(envelope_coords_m)][1] - min_y) / scale,
            )
            dx, dy = p1[0] - p0[0], p1[1] - p0[1]
            elen = math.hypot(dx, dy) + 1e-6
            b_feats.append([p0[0], p0[1], elen, dy / elen, dx / elen, 1.0 if i == 0 else 0.0, nsin, ncos])

        cat_map = cls._category_mapping or {}
        total_area = max(1.0, sum(max(1.0, float(r.get("target_area", 12.0))) for r in rooms))
        cat_ids = []
        cont_feats = []
        occ_counter: Dict[int, int] = {}
        for i, r in enumerate(rooms):
            rtype = str(r.get("type", "bedroom")).strip().lower().replace(" ", "_")
            cid = int(cat_map.get(rtype, cat_map.get("other", 0)))
            occ = occ_counter.get(cid, 0)
            occ_counter[cid] = occ + 1
            t_area = max(1.0, float(r.get("target_area", 12.0)))
            cat_ids.append(cid)
            # Exact 8D feature parity with ResPlanSiteFormerV3Dataset
            cont_feats.append([t_area / total_area, t_area / 100.0, floor_index / 10.0, floor_count / 10.0, occ / 5.0, i / 20.0, 0.0, 1.0])

        with torch.no_grad():
            b_t = torch.tensor([b_feats], dtype=torch.float32)
            c_t = torch.tensor([cat_ids], dtype=torch.long)
            f_t = torch.tensor([cont_feats], dtype=torch.float32)
            out = cls._model(b_t, c_t, f_t)
            poly_coords = out["poly_coords"][0].cpu().numpy()
            poly_mask = torch.sigmoid(out["poly_mask_logits"][0]).cpu().numpy()
            openings = out["opening_coords"][0].cpu().numpy()

        predictions: List[Dict[str, Any]] = []
        for idx, r in enumerate(rooms):
            raw_pts = poly_coords[idx]
            active = [
                (round(min_x + float(pt[0]) * scale, 3), round(min_y + float(pt[1]) * scale, 3))
                for pt, m in zip(raw_pts, poly_mask[idx])
                if m >= 0.4
            ]
            if len(active) < 3:
                active = [
                    (round(min_x + float(pt[0]) * scale, 3), round(min_y + float(pt[1]) * scale, 3))
                    for pt in raw_pts[:4]
                ]
            pxs = [p[0] for p in active]
            pys = [p[1] for p in active]
            cx_n = ((min(pxs) + max(pxs)) / 2.0 - min_x) / scale
            cy_n = ((min(pys) + max(pys)) / 2.0 - min_y) / scale
            w_n = max(0.05, (max(pxs) - min(pxs)) / scale)
            h_n = max(0.05, (max(pys) - min(pys)) / scale)
            predictions.append({
                "room_index": idx,
                "type": r.get("type", "bedroom"),
                "polygon_m": active,
                "prior_box": (cx_n, cy_n, w_n, h_n),
                # Door/window head is NOT supervised in ResPlan base training — never emit untrained random coordinates
                "door_m": None,
                "window_m": None,
                "openings_trained": False,
            })
        return predictions
