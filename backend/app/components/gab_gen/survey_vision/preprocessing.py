"""
GAB-Gen Survey Vision Preprocessing & OpenCV Geometry Engine (v2.0 Rebuilt).
Multi-pass OpenCV pipeline engineered for real Sri Lankan survey/deed plans:
- Handles multi-page PDFs (PyMuPDF / pypdf), scanned deeds, and phone photos.
- Illumination / shadow normalization (division by morphological background) so
  uneven lighting on photographed deeds does not break boundary detection.
- Dual-stream output:
  1. ocr_ready: upscaled, denoised, CLAHE-enhanced grayscale for EasyOCR.
  2. geometry_ready: cleaned binary line mask for contour & Hough extraction.
- Parcel polygon contour detector that rejects outer page frames & tiny noise,
  isolating the actual land parcel polygon (3 to 14 vertices).
- North arrow symbol detector using shape solidity, aspect ratio, and tip moments.
"""
import io
import math
from typing import Any, Dict, List, Optional, Tuple
import numpy as np

try:
    import cv2
    HAS_CV2 = True
except ImportError:
    HAS_CV2 = False

try:
    import fitz  # PyMuPDF
    HAS_FITZ = True
except ImportError:
    HAS_FITZ = False

try:
    import pypdf
    HAS_PYPDF = True
except ImportError:
    HAS_PYPDF = False

from PIL import Image


def get_pdf_page_count(file_bytes: bytes) -> int:
    """Inspects a PDF document and returns its total page count."""
    if not file_bytes or not file_bytes.startswith(b"%PDF-"):
        raise ValueError("Corrupted or unreadable PDF document: missing %PDF- header.")

    if HAS_FITZ:
        try:
            doc = fitz.open(stream=file_bytes, filetype="pdf")
            if doc.is_encrypted:
                doc.close()
                raise ValueError("PDF document is encrypted and cannot be read.")
            count = len(doc)
            doc.close()
            if count < 1:
                raise ValueError("PDF document contains no pages.")
            return count
        except ValueError:
            raise
        except Exception as e:
            raise ValueError(f"Corrupted or unreadable PDF document: {e}")

    if HAS_PYPDF:
        try:
            reader = pypdf.PdfReader(io.BytesIO(file_bytes))
            if reader.is_encrypted:
                raise ValueError("PDF document is encrypted and cannot be read.")
            count = len(reader.pages)
            if count < 1:
                raise ValueError("PDF document contains no pages.")
            return count
        except ValueError:
            raise
        except Exception as e:
            raise ValueError(f"Corrupted or unreadable PDF document: {e}")

    raise ValueError("No PDF engine (PyMuPDF or pypdf) available to inspect PDF.")


def load_image_from_bytes(
    file_bytes: bytes,
    ext: str = ".png",
    page_number: int = 1,
    dpi: int = 250,
) -> Tuple[Optional[np.ndarray], Dict[str, Any]]:
    """
    Loads an image or renders a specific PDF page into an OpenCV BGR numpy array.
    """
    ext_clean = (ext or ".png").lower().lstrip(".")
    meta: Dict[str, Any] = {"total_pages": 1, "selected_page": page_number, "source_type": ext_clean}

    if ext_clean == "pdf":
        total_pages = get_pdf_page_count(file_bytes)
        meta["total_pages"] = total_pages
        if page_number < 1 or page_number > total_pages:
            raise ValueError(f"Requested page {page_number} out of range (1..{total_pages}).")
        if not HAS_FITZ:
            raise ValueError("PyMuPDF (fitz) is required to rasterize PDF survey plans.")
        doc = fitz.open(stream=file_bytes, filetype="pdf")
        try:
            page = doc.load_page(page_number - 1)
            zoom = dpi / 72.0
            pix = page.get_pixmap(matrix=fitz.Matrix(zoom, zoom), alpha=False)
            img_rgb = np.frombuffer(pix.samples, dtype=np.uint8).reshape(pix.height, pix.width, pix.n)
            if pix.n == 3:
                img_bgr = cv2.cvtColor(img_rgb, cv2.COLOR_RGB2BGR) if HAS_CV2 else img_rgb[:, :, ::-1]
            else:
                img_bgr = cv2.cvtColor(img_rgb, cv2.COLOR_GRAY2BGR) if HAS_CV2 else np.stack([img_rgb] * 3, axis=-1)
            return img_bgr, meta
        finally:
            doc.close()

    # Standard image formats (PNG, JPG, JPEG, TIFF, WEBP)
    try:
        pil_img = Image.open(io.BytesIO(file_bytes))
        pil_img.load()
        rgb = np.array(pil_img.convert("RGB"))
        img_bgr = cv2.cvtColor(rgb, cv2.COLOR_RGB2BGR) if HAS_CV2 else rgb[:, :, ::-1]
        return img_bgr, meta
    except Exception as e:
        raise ValueError(f"Corrupted or invalid image file: {e}")


def normalize_illumination(gray: np.ndarray) -> np.ndarray:
    """
    Removes uneven lighting and phone-camera shadows from deed photographs
    by dividing the grayscale image by a smooth morphological background estimate.
    """
    if not HAS_CV2:
        return gray
    ksize = max(31, (min(gray.shape[:2]) // 15) | 1)
    kernel = cv2.getStructuringElement(cv2.MORPH_ELLIPSE, (ksize, ksize))
    bg = cv2.morphologyEx(gray, cv2.MORPH_CLOSE, kernel)
    bg = cv2.GaussianBlur(bg, (0, 0), sigmaX=ksize / 4.0)
    bg = np.clip(bg, 1, 255).astype(np.float32)
    norm = np.clip((gray.astype(np.float32) / bg) * 255.0, 0, 255).astype(np.uint8)
    return norm


def detect_skew_angle(binary_inv: np.ndarray) -> float:
    """Estimates dominant document skew angle in degrees using Hough line orientations."""
    if not HAS_CV2 or binary_inv is None:
        return 0.0
    h, w = binary_inv.shape[:2]
    min_len = max(40, int(min(h, w) * 0.12))
    lines = cv2.HoughLinesP(
        binary_inv, 1, np.pi / 180.0, threshold=60, minLineLength=min_len, maxLineGap=15
    )
    if lines is None or len(lines) == 0:
        return 0.0

    angles = []
    for seg in np.reshape(lines, (-1, 4)):
        x1, y1, x2, y2 = [int(v) for v in seg]
        dx = x2 - x1
        dy = y2 - y1
        if abs(dx) < 1 and abs(dy) < 1:
            continue
        ang = math.degrees(math.atan2(dy, dx))
        # Fold to [-45, 45] around horizontal/vertical axes
        while ang <= -45.0:
            ang += 90.0
        while ang > 45.0:
            ang -= 90.0
        if abs(ang) <= 15.0:
            angles.append(ang)

    if not angles:
        return 0.0
    return float(np.median(angles))


def detect_lines(binary_inv: np.ndarray) -> List[Dict[str, Any]]:
    """Detects dominant straight boundary line segments using Probabilistic Hough Transform."""
    if not HAS_CV2 or binary_inv is None:
        return []
    h, w = binary_inv.shape[:2]
    min_len = max(28, int(min(h, w) * 0.05))
    max_gap = max(8, int(min(h, w) * 0.015))
    raw = cv2.HoughLinesP(
        binary_inv, 1, np.pi / 180.0, threshold=45, minLineLength=min_len, maxLineGap=max_gap
    )
    if raw is None:
        return []

    segments: List[Dict[str, Any]] = []
    for seg in np.reshape(raw, (-1, 4)):
        x1, y1, x2, y2 = [int(v) for v in seg]
        length = math.hypot(x2 - x1, y2 - y1)
        if length < min_len:
            continue
        # Compass azimuth: 0° = Up (North), 90° = Right (East), clockwise
        dx = x2 - x1
        dy = y1 - y2  # invert Y
        azimuth = (math.degrees(math.atan2(dx, dy)) + 360.0) % 360.0
        segments.append({
            "p1": [x1, y1],
            "p2": [x2, y2],
            "length": round(length, 2),
            "angle": round(azimuth, 2),
        })

    segments.sort(key=lambda s: s["length"], reverse=True)
    return segments[:150]


def detect_north_arrow_candidates(binary_inv: np.ndarray) -> List[Dict[str, Any]]:
    """
    Detects candidate North arrow symbols using contour geometry (slender vertical
    pointer shafts or compass stars/arrowheads), rejecting tiny text noise.
    """
    if not HAS_CV2 or binary_inv is None:
        return []
    h_img, w_img = binary_inv.shape[:2]
    img_area = float(h_img * w_img)
    contours, _ = cv2.findContours(binary_inv, cv2.RETR_EXTERNAL, cv2.CHAIN_APPROX_SIMPLE)
    candidates: List[Dict[str, Any]] = []

    for cnt in contours:
        area = cv2.contourArea(cnt)
        if area < 80 or area > img_area * 0.05:
            continue
        x, y, w, h = cv2.boundingRect(cnt)
        if w < 6 or h < 14:
            continue
        aspect = h / float(w)
        peri = cv2.arcLength(cnt, True)
        if peri <= 0:
            continue
        approx = cv2.approxPolyDP(cnt, 0.04 * peri, True)

        # North arrows are either tall slender pointers (aspect 1.4..12) or 4/8-point compass roses
        is_pointer = 1.4 <= aspect <= 12.0 and len(approx) in (3, 4, 5, 6, 7)
        is_compass_rose = 0.75 <= aspect <= 1.35 and 6 <= len(approx) <= 12 and area >= 350

        if not (is_pointer or is_compass_rose):
            continue

        M = cv2.moments(cnt)
        cx = int(M["m10"] / M["m00"]) if M["m00"] != 0 else x + w // 2
        cy = int(M["m01"] / M["m00"]) if M["m00"] != 0 else y + h // 2

        # Furthest vertex from centroid indicates pointer tip
        furthest_pt = max((p[0] for p in cnt), key=lambda pt: (pt[0] - cx) ** 2 + (pt[1] - cy) ** 2)
        dx = float(furthest_pt[0] - cx)
        dy = float(cy - furthest_pt[1])  # Up is +Y
        compass_deg = (math.degrees(math.atan2(dx, dy)) + 360.0) % 360.0

        # Prefer upper half of the sheet where North arrows are conventionally drawn
        upper_bonus = 0.12 if cy < h_img * 0.45 else 0.0
        conf = min(0.95, (0.80 if is_compass_rose else 0.72) + upper_bonus)

        candidates.append({
            "bbox": [int(x), int(y), int(w), int(h)],
            "center": [cx, cy],
            "area": round(float(area), 1),
            "aspect_ratio": round(aspect, 2),
            "num_vertices": len(approx),
            "angle": round(compass_deg, 1),
            "confidence": round(conf, 2),
        })

    candidates.sort(key=lambda c: (c["confidence"], c["area"]), reverse=True)
    return candidates[:20]


def detect_parcel_polygon_contour(binary_inv: np.ndarray) -> Optional[Dict[str, Any]]:
    """
    Isolates the dominant closed land parcel polygon from the survey plan.
    - Uses morphological closing to heal small gaps in scanned boundary lines.
    - Rejects outer sheet borders (touching image edges or > 70% of image area).
    - Scores candidates by compactness, centrality, and realistic vertex count (3..12).
    """
    if not HAS_CV2 or binary_inv is None:
        return None

    h_img, w_img = binary_inv.shape[:2]
    img_area = float(h_img * w_img)
    margin = max(6, int(min(h_img, w_img) * 0.015))

    # Heal tiny breaks in scanned boundary lines
    heal_kernel = cv2.getStructuringElement(cv2.MORPH_RECT, (3, 3))
    healed = cv2.morphologyEx(binary_inv, cv2.MORPH_CLOSE, heal_kernel, iterations=2)

    contours, _ = cv2.findContours(healed, cv2.RETR_LIST, cv2.CHAIN_APPROX_SIMPLE)
    best_candidate: Optional[Dict[str, Any]] = None
    best_score = -1.0

    for cnt in contours:
        area = cv2.contourArea(cnt)
        # Parcel should be between 2% and 70% of the total image area
        if area < img_area * 0.02 or area > img_area * 0.70:
            continue

        x, y, w, h = cv2.boundingRect(cnt)
        # Reject full-page border frames
        touches_all_sides = (x <= margin and y <= margin and (x + w) >= w_img - margin and (y + h) >= h_img - margin)
        if touches_all_sides:
            continue

        peri = cv2.arcLength(cnt, True)
        if peri <= 0:
            continue

        # Try multi-tier Douglas-Peucker simplification to get clean architectural vertices
        chosen_approx = None
        for eps_factor in (0.015, 0.022, 0.03, 0.01):
            approx = cv2.approxPolyDP(cnt, eps_factor * peri, True)
            if 3 <= len(approx) <= 12:
                chosen_approx = approx
                break

        if chosen_approx is None:
            continue

        # Score: prefer medium-large closed polygons near the center with 4-7 clean sides
        area_ratio = area / img_area
        cx = x + w / 2.0
        cy = y + h / 2.0
        dist_from_center = math.hypot((cx - w_img / 2.0) / w_img, (cy - h_img / 2.0) / h_img)
        centrality = max(0.0, 1.0 - dist_from_center)
        n_verts = len(chosen_approx)
        vert_bonus = 1.2 if 4 <= n_verts <= 7 else 0.85

        score = area_ratio * (0.6 + 0.4 * centrality) * vert_bonus
        if score > best_score:
            best_score = score
            pts = [[int(p[0][0]), int(p[0][1])] for p in chosen_approx]
            # Ensure clockwise ordering in image coordinates
            signed_area = 0.0
            for i in range(len(pts)):
                x1, y1 = pts[i]
                x2, y2 = pts[(i + 1) % len(pts)]
                signed_area += (x1 * y2 - x2 * y1)
            if signed_area < 0:
                pts.reverse()

            edges = []
            for i in range(len(pts)):
                p1 = pts[i]
                p2 = pts[(i + 1) % len(pts)]
                dx = p2[0] - p1[0]
                dy = p1[1] - p2[1]  # invert Y so Up is North (0 deg)
                length = math.hypot(dx, dy)
                angle = (math.degrees(math.atan2(dx, dy)) + 360.0) % 360.0
                edges.append({
                    "p1": p1,
                    "p2": p2,
                    "length": round(length, 2),
                    "angle": round(angle, 2),
                })

            best_candidate = {
                "vertices": pts,
                "edges": edges,
                "area_px": round(float(area), 2),
                "perimeter_px": round(float(peri), 2),
                "bbox": [int(x), int(y), int(w), int(h)],
            }

    return best_candidate


def preprocess_survey_image(img_bgr: np.ndarray) -> Dict[str, Any]:
    """
    Runs the complete dual-stream OpenCV preprocessing pipeline:
    1. Grayscale & illumination normalization
    2. Bilateral denoising + CLAHE contrast enhancement (ocr_ready)
    3. Adaptive + Otsu hybrid binarization (geometry_ready)
    4. Auto-deskewing if skew is between 0.5° and 15°
    5. Hough lines, North arrow candidates, and dominant parcel polygon contour
    """
    if img_bgr is None:
        raise ValueError("Input image is None.")

    h, w = img_bgr.shape[:2]

    if not HAS_CV2:
        gray = np.mean(img_bgr, axis=2).astype(np.uint8) if img_bgr.ndim == 3 else img_bgr
        return {
            "gray": gray,
            "binary": gray,
            "ocr_ready": gray,
            "geometry_ready": gray,
            "bgr_aligned": img_bgr,
            "skew_angle": 0.0,
            "lines": [],
            "north_symbol_candidates": [],
            "parcel_contour": None,
            "dimensions": {"width": w, "height": h},
        }

    gray = cv2.cvtColor(img_bgr, cv2.COLOR_BGR2GRAY) if img_bgr.ndim == 3 else img_bgr.copy()

    # 1. Remove uneven shadows on phone-captured deeds
    illum_norm = normalize_illumination(gray)

    # 2. OCR-ready stream: mild denoise + CLAHE contrast
    denoised = cv2.bilateralFilter(illum_norm, d=5, sigmaColor=40, sigmaSpace=40)
    clahe = cv2.createCLAHE(clipLimit=2.2, tileGridSize=(8, 8))
    ocr_ready = clahe.apply(denoised)

    # 3. Geometry-ready stream: hybrid Adaptive + Otsu inverted binary mask
    block_size = max(15, (min(h, w) // 40) | 1)
    adapt = cv2.adaptiveThreshold(
        illum_norm, 255, cv2.ADAPTIVE_THRESH_GAUSSIAN_C, cv2.THRESH_BINARY_INV, block_size, 10
    )
    _, otsu = cv2.threshold(illum_norm, 0, 255, cv2.THRESH_BINARY_INV + cv2.THRESH_OTSU)
    binary_inv = cv2.bitwise_and(adapt, otsu)
    # Remove single-pixel speckle noise
    open_k = cv2.getStructuringElement(cv2.MORPH_RECT, (2, 2))
    binary_inv = cv2.morphologyEx(binary_inv, cv2.MORPH_OPEN, open_k)

    # 4. Auto-deskew
    skew_angle = detect_skew_angle(binary_inv)
    if 0.5 < abs(skew_angle) < 15.0:
        center = (w // 2, h // 2)
        rot_mat = cv2.getRotationMatrix2D(center, skew_angle, 1.0)
        binary_inv = cv2.warpAffine(binary_inv, rot_mat, (w, h), flags=cv2.INTER_NEAREST, borderValue=0)
        ocr_ready = cv2.warpAffine(ocr_ready, rot_mat, (w, h), flags=cv2.INTER_CUBIC, borderMode=cv2.BORDER_REPLICATE)
        img_bgr = cv2.warpAffine(img_bgr, rot_mat, (w, h), flags=cv2.INTER_CUBIC, borderMode=cv2.BORDER_REPLICATE)
    else:
        skew_angle = 0.0

    # 5. Extract geometric primitives
    lines = detect_lines(binary_inv)
    north_candidates = detect_north_arrow_candidates(binary_inv)
    parcel_contour = detect_parcel_polygon_contour(binary_inv)

    return {
        "gray": ocr_ready,
        "binary": binary_inv,
        "ocr_ready": ocr_ready,
        "geometry_ready": binary_inv,
        "bgr_aligned": img_bgr,
        "skew_angle": round(skew_angle, 2),
        "lines": lines,
        "north_symbol_candidates": north_candidates,
        "parcel_contour": parcel_contour,
        "dimensions": {"width": w, "height": h},
    }
