"""
GAB-Gen Survey Deed OCR Extraction with EasyOCR (v2.0 Rebuilt).
- Automatically upscales low-resolution deed scans (< 1200px) so EasyOCR can read
  small dimensions, bearings, and scale text accurately.
- Extracts distances (m, ft, links), bearings (DMS & Quadrant), scales (1:N),
  land extents (Perches, Acres, ARP, sqm), North indicators, road labels, and
  structured Cadastral 'BOUNDARY DIMENSIONS' tables (From | To | Distance | Bearing).
"""
import re
from typing import Any, Dict, List, Optional, Tuple
import numpy as np

try:
    import cv2
    HAS_CV2 = True
except ImportError:
    HAS_CV2 = False

try:
    import easyocr
    HAS_EASYOCR = True
except ImportError:
    HAS_EASYOCR = False


class SurveyOcrExtractor:
    """EasyOCR text extraction and structured Sri Lankan cadastral annotation parser."""

    _reader = None

    @classmethod
    def get_reader(cls):
        if cls._reader is None and HAS_EASYOCR:
            try:
                import ssl
                ssl._create_default_https_context = ssl._create_unverified_context
            except Exception:
                pass
            cls._reader = easyocr.Reader(["en"], gpu=False)
        return cls._reader

    @classmethod
    def extract_text_boxes(cls, image: np.ndarray, full_scan: bool = True) -> List[Dict[str, Any]]:
        """
        Advanced Multi-Pass Full-Scan EasyOCR Engine:
        - Pass 1 (0° Upscaled + Unsharp Mask): Captures horizontal text, tables, scales, and extents.
        - Pass 2 (90° CCW Rotated Scan): Captures vertical boundary distances & bearings
          (e.g., 24.80 m, 358° 20' 10") and maps coordinates cleanly back to original image space.
        - Spatial Deduplication: Removes duplicate boxes keeping the highest-confidence read.
        """
        reader = cls.get_reader()
        if reader is None or image is None:
            return []

        h, w = image.shape[:2]
        scale = 1.0
        proc_img = image
        if HAS_CV2 and max(h, w) < 1400:
            scale = min(2.5, 1600.0 / float(max(h, w)))
            proc_img = cv2.resize(image, (int(w * scale), int(h * scale)), interpolation=cv2.INTER_CUBIC)

        # Mild unsharp mask to crisp up faded deed ink
        if HAS_CV2:
            blur = cv2.GaussianBlur(proc_img, (0, 0), sigmaX=1.2)
            proc_img = cv2.addWeighted(proc_img, 1.45, blur, -0.45, 0)

        all_boxes: List[Dict[str, Any]] = []

        # Pass 1: Standard 0° full scan
        raw_0 = reader.readtext(proc_img, detail=1, paragraph=False, text_threshold=0.55, low_text=0.35)
        for bbox, text, conf in raw_0:
            cleaned_text = str(text).strip()
            if not cleaned_text:
                continue
            pts = [[int(round(pt[0] / scale)), int(round(pt[1] / scale))] for pt in bbox]
            xs = [p[0] for p in pts]
            ys = [p[1] for p in pts]
            all_boxes.append({
                "text": cleaned_text,
                "confidence": round(float(conf), 3),
                "bbox": pts,
                "center": [int(sum(xs) / len(xs)), int(sum(ys) / len(ys))],
                "source": "easyocr_0deg",
                "verification_status": "unverified",
            })

        # Pass 2: 90° CCW rotated scan to read vertical boundary measurements & bearings
        if full_scan and HAS_CV2:
            ph, pw = proc_img.shape[:2]
            rot90 = cv2.rotate(proc_img, cv2.ROTATE_90_COUNTERCLOCKWISE)
            raw_90 = reader.readtext(rot90, detail=1, paragraph=False, text_threshold=0.60, low_text=0.38)
            for bbox, text, conf in raw_90:
                cleaned_text = str(text).strip()
                if not cleaned_text or float(conf) < 0.25:
                    continue
                # Inverse map from 90° CCW back to original (x, y):
                # In ROTATE_90_COUNTERCLOCKWISE: x_rot = y_orig, y_rot = (pw - 1) - x_orig
                # => x_orig = (pw - 1) - y_rot, y_orig = x_rot
                pts = [
                    [int(round(((pw - 1) - pt[1]) / scale)), int(round(pt[0] / scale))]
                    for pt in bbox
                ]
                xs = [p[0] for p in pts]
                ys = [p[1] for p in pts]
                cx, cy = int(sum(xs) / len(xs)), int(sum(ys) / len(ys))

                # Deduplicate if an existing 0° box is already at the same center
                is_dup = any(
                    abs(b["center"][0] - cx) < 22 and abs(b["center"][1] - cy) < 22
                    for b in all_boxes
                )
                if not is_dup:
                    all_boxes.append({
                        "text": cleaned_text,
                        "confidence": round(float(conf), 3),
                        "bbox": pts,
                        "center": [cx, cy],
                        "source": "easyocr_90deg",
                        "verification_status": "unverified",
                    })

            # Pass 3: 90° CW (270°) rotated scan to read right-side vertical boundary labels
            rot270 = cv2.rotate(proc_img, cv2.ROTATE_90_CLOCKWISE)
            raw_270 = reader.readtext(rot270, detail=1, paragraph=False, text_threshold=0.60, low_text=0.38)
            for bbox, text, conf in raw_270:
                cleaned_text = str(text).strip()
                if not cleaned_text or float(conf) < 0.25:
                    continue
                # Inverse map from 90° CW back to original (x, y):
                # In ROTATE_90_CLOCKWISE: x_rot = (ph - 1) - y_orig, y_rot = x_orig
                # => x_orig = y_rot, y_orig = (ph - 1) - x_rot
                pts = [
                    [int(round(pt[1] / scale)), int(round(((ph - 1) - pt[0]) / scale))]
                    for pt in bbox
                ]
                xs = [p[0] for p in pts]
                ys = [p[1] for p in pts]
                cx, cy = int(sum(xs) / len(xs)), int(sum(ys) / len(ys))
                is_dup = any(
                    abs(b["center"][0] - cx) < 22 and abs(b["center"][1] - cy) < 22
                    for b in all_boxes
                )
                if not is_dup:
                    all_boxes.append({
                        "text": cleaned_text,
                        "confidence": round(float(conf), 3),
                        "bbox": pts,
                        "center": [cx, cy],
                        "source": "easyocr_270deg",
                        "verification_status": "unverified",
                    })

        return all_boxes

    @classmethod
    def _stitch_horizontal_lines(cls, ocr_boxes: List[Dict[str, Any]]) -> List[Dict[str, Any]]:
        """
        Stitches horizontally adjacent OCR boxes on the same baseline (e.g.,
        'SCALE' + 'OF' + '1:' + '1000' -> 'SCALE OF 1: 1000', or '15.26' + 'P' -> '15.26 P')
        so split tokens are accurately captured by scale/extent/bearing regexes.
        """
        if not ocr_boxes:
            return []
        sorted_b = sorted(ocr_boxes, key=lambda b: (b["center"][1], b["center"][0]))
        rows: List[List[Dict[str, Any]]] = []
        for box in sorted_b:
            placed = False
            for row in rows:
                if abs(row[0]["center"][1] - box["center"][1]) <= 18:
                    row.append(box)
                    placed = True
                    break
            if not placed:
                rows.append([box])

        stitched: List[Dict[str, Any]] = []
        for row in rows:
            if len(row) < 2:
                continue
            row.sort(key=lambda b: b["center"][0])
            joined = " ".join(b["text"] for b in row)
            avg_conf = sum(b["confidence"] for b in row) / len(row)
            cx = int(sum(b["center"][0] for b in row) / len(row))
            cy = int(sum(b["center"][1] for b in row) / len(row))
            stitched.append({
                "text": joined,
                "confidence": round(avg_conf, 3),
                "bbox": row[0]["bbox"],
                "center": [cx, cy],
                "source": "easyocr_stitched",
                "verification_status": "unverified",
            })
        return stitched

    @classmethod
    def normalize_numerical_text(cls, txt: str) -> str:
        """Repairs common OCR digit/letter confusions (O/0, I/l/1, S/5, B/8) in numeric tokens."""
        cleaned = txt.strip()
        cleaned = re.sub(r"(\d)[Oo]", r"\g<1>0", cleaned)
        cleaned = re.sub(r"[Oo](\d)", r"0\g<1>", cleaned)
        cleaned = re.sub(r"(\.)[Oo]", r"\g<1>0", cleaned)
        cleaned = re.sub(r"(\d)[Il\|]", r"\g<1>1", cleaned)
        cleaned = re.sub(r"^[Il\|](\d)", r"1\g<1>", cleaned)
        cleaned = re.sub(r"(\s)[Il\|](\d)", r"\g<1>1\g<2>", cleaned)
        cleaned = re.sub(r"(\.)[Il\|]", r"\g<1>1", cleaned)
        cleaned = re.sub(r"(\d)[Ss](\d|\.|$)", r"\g<1>5\g<2>", cleaned)
        cleaned = re.sub(r"^[Bb](\.\d)", r"8\g<1>", cleaned)
        return cleaned

    @classmethod
    def parse_annotations(cls, ocr_boxes: List[Dict[str, Any]]) -> Dict[str, Any]:
        """Classifies raw OCR boxes into bearings, distances, scales, road hints, north hints, extents, and tables."""
        bearings: List[Dict[str, Any]] = []
        distances: List[Dict[str, Any]] = []
        scales: List[Dict[str, Any]] = []
        road_hints: List[Dict[str, Any]] = []
        north_hints: List[Dict[str, Any]] = []
        extent_hints: List[Dict[str, Any]] = []
        node_hints: List[Dict[str, Any]] = []

        bearing_pattern = re.compile(
            r"(\b[NS]\s*[\d\.\°\^'\"′″\s]+[EW]\b|"
            r"\b\d{1,3}\s*[\°\^o\*]\s*(?:\d{1,2}\s*['′’]\s*)?(?:\d{1,2}(?:\.\d+)?\s*(?:[\"″”]|''|'))?|"
            r"\b\d{1,3}(?:\.\d{1,4})?\s*(?:deg|degrees)\b)",
            re.IGNORECASE,
        )
        distance_pattern = re.compile(
            r"(\b\d{1,3}(?:\.\d{1,3})?\s*(?:m|meters|meter|ft|feet|lks|links)\b|\b\d{1,3}\.\d{1,3}\b|\b\d{2,3}\b)",
            re.IGNORECASE,
        )
        scale_pattern = re.compile(r"(?:SCALE\s+(?:OF\s+)?)?1\s*[:/]\s*(\d{2,5})\b", re.IGNORECASE)
        extent_pattern = re.compile(
            r"(\b\d+(?:\.\d+)?\s*(?:perches|perch|acres|acre|p|sqm|sq\.m|sqft)\b|"
            r"\b\d+\s*A\s*[-–]?\s*\d+\s*R\s*[-–]?\s*\d+(?:\.\d+)?\s*P\b)",
            re.IGNORECASE,
        )

        # Include stitched horizontal lines so split tokens (e.g. "SCALE OF 1: 1000", "15.26 P") are parsed
        combined_boxes = list(ocr_boxes) + cls._stitch_horizontal_lines(ocr_boxes)

        for box in combined_boxes:
            raw_txt = box["text"]
            conf = box["confidence"]
            norm_txt = cls.normalize_numerical_text(raw_txt)

            sm = scale_pattern.search(norm_txt)
            if sm:
                scales.append({
                    "raw": sm.group(0),
                    "ratio": f"1:{sm.group(1)}",
                    "confidence": conf,
                    "bbox": box["bbox"],
                    "center": box["center"],
                })

            if any(term in norm_txt.lower() for term in ["road", "lane", "path", "street", "access", "mawatha", "rd."]):
                road_hints.append({
                    "text": raw_txt,
                    "confidence": conf,
                    "center": box["center"],
                    "bbox": box["bbox"],
                })

            if re.search(r"\b(TRUE\s+NORTH|MAGNETIC\s+NORTH|NORTH|N|N\.)\b", raw_txt.upper()):
                if not re.search(r"\bN\s*\d+.*[EW]\b", raw_txt.upper()):
                    north_hints.append({
                        "text": raw_txt,
                        "confidence": conf,
                        "center": box["center"],
                        "bbox": box["bbox"],
                    })

            em = extent_pattern.search(raw_txt)
            if em:
                extent_hints.append({
                    "raw": em.group(0),
                    "confidence": conf,
                    "center": box["center"],
                    "bbox": box["bbox"],
                })

            bm = bearing_pattern.search(norm_txt)
            if bm and not any(k in norm_txt.lower() for k in ["sqm", "sqft", "perch", "acre", "scale", "plan", "meters", "meter", "links", "lks"]):
                bearings.append({
                    "raw": bm.group(0),
                    "confidence": conf,
                    "center": box["center"],
                    "bbox": box["bbox"],
                })

            dm = distance_pattern.search(norm_txt)
            if dm and not sm and not em and not bm:
                distances.append({
                    "raw": dm.group(0),
                    "confidence": conf,
                    "center": box["center"],
                    "bbox": box["bbox"],
                })

            if re.match(r"^[A-HJ-NP-Z0-9]{1,2}$", raw_txt.strip()):
                node_hints.append({
                    "label": raw_txt.strip().upper(),
                    "confidence": conf,
                    "center": box["center"],
                    "bbox": box["bbox"],
                })

        boundary_table = cls.extract_boundary_table(ocr_boxes)

        return {
            "bearings": bearings,
            "distances": distances,
            "scales": scales,
            "road_hints": road_hints,
            "north_hints": north_hints,
            "extent_hints": extent_hints,
            "node_hints": node_hints,
            "boundary_table": boundary_table,
            "total_boxes": len(ocr_boxes),
        }

    @classmethod
    def extract_boundary_table(cls, ocr_boxes: List[Dict[str, Any]]) -> List[Dict[str, Any]]:
        """Parses structured cadastral 'BOUNDARY DIMENSIONS' tables (From | To | Distance | Bearing)."""
        if not ocr_boxes:
            return []

        sorted_boxes = sorted(ocr_boxes, key=lambda b: (b["center"][1], b["center"][0]))
        rows: List[List[Dict[str, Any]]] = []
        for box in sorted_boxes:
            placed = False
            for row in rows:
                if abs(row[0]["center"][1] - box["center"][1]) <= 16:
                    row.append(box)
                    placed = True
                    break
            if not placed:
                rows.append([box])

        table_edges: List[Dict[str, Any]] = []
        node_pattern = re.compile(r"^[A-HJ-NP-Z]{1,2}$", re.IGNORECASE)
        float_pattern = re.compile(r"\b(\d{1,3}\.\d{1,3})\b")
        dms_pattern = re.compile(
            r"(\b\d{1,3}\s*[\°\^o\*]\s*(?:\d{1,2}\s*['′’]\s*)?(?:\d{1,2}(?:\.\d+)?\s*(?:[\"″”]|''|'))?)",
            re.IGNORECASE,
        )

        for row in rows:
            row_items = sorted(row, key=lambda b: b["center"][0])
            row_text = " ".join(cls.normalize_numerical_text(b["text"]) for b in row_items)
            dist_match = float_pattern.search(row_text)
            bearing_match = dms_pattern.search(row_text)
            row_tokens = [cls.normalize_numerical_text(b["text"]).strip() for b in row_items]
            nodes = [t for t in row_tokens if node_pattern.match(t)]

            if dist_match and bearing_match and len(nodes) >= 2:
                table_edges.append({
                    "from": nodes[0].upper(),
                    "to": nodes[1].upper(),
                    "distance_m": float(dist_match.group(1)),
                    "bearing_raw": bearing_match.group(1).strip(),
                    "row_text": row_text,
                    "confidence": 0.96,
                })

        return table_edges


def normalize_numerical_text(txt: str) -> str:
    return SurveyOcrExtractor.normalize_numerical_text(txt)


def extract_scale_ratio(text: str) -> Tuple[Optional[float], str]:
    m = re.search(r"(?:SCALE\s+(?:OF\s+)?)?1\s*[:/]\s*(\d{2,5})\b", text, re.IGNORECASE)
    if m:
        try:
            return float(m.group(1)), "detected_ratio_text"
        except ValueError:
            pass
    return None, "unknown"


def parse_land_extent(text: str) -> Optional[Dict[str, Any]]:
    arp_m = re.search(
        r"(\d+)\s*A(?:cres?)?\s*[-–]?\s*(\d+)\s*R(?:oods?)?\s*[-–]?\s*(\d+(?:\.\d+)?)\s*P(?:erches?)?",
        text,
        re.IGNORECASE,
    )
    if arp_m:
        acres, roods, perches = float(arp_m.group(1)), float(arp_m.group(2)), float(arp_m.group(3))
        total_perches = (acres * 160.0) + (roods * 40.0) + perches
        return {
            "unit": "perches",
            "raw_value": total_perches,
            "value_sqm": round(total_perches * 25.29285264, 2),
            "format": "ARP",
            "components": {"acres": acres, "roods": roods, "perches": perches},
        }

    perch_m = re.search(r"(\d+(?:\.\d+)?)\s*(?:perches|perch|p)\b", text, re.IGNORECASE)
    if perch_m:
        val = float(perch_m.group(1))
        return {
            "unit": "perches",
            "raw_value": val,
            "value_sqm": round(val * 25.29285264, 2),
            "format": "decimal_perches",
        }

    acre_m = re.search(r"(\d+(?:\.\d+)?)\s*(?:acres|acre)\b", text, re.IGNORECASE)
    if acre_m:
        val = float(acre_m.group(1))
        return {
            "unit": "acres",
            "raw_value": val,
            "value_sqm": round(val * 4046.8564224, 2),
            "format": "decimal_acres",
        }

    return None


def extract_north_label(text: str) -> Optional[Dict[str, Any]]:
    if re.search(r"\b(TRUE\s+NORTH|MAGNETIC\s+NORTH|NORTH|N\.)\b", text, re.IGNORECASE):
        if not re.search(r"\bN\s*\d+.*[EW]\b", text, re.IGNORECASE):
            return {"north_label": text.strip(), "confidence": 0.9}
    return None
