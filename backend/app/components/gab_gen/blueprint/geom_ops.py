"""
Geometric Operations and Topological Repair Utilities.
Guarantees robust boolean operations (intersection, difference, union) without GEOS TopologyExceptions.
Uses shapely.set_precision and shapely.validation.make_valid to prevent side location conflicts.
"""
from typing import Any, List, Optional
import shapely
from shapely.geometry import Polygon, MultiPolygon, LineString, Point
from shapely.validation import make_valid
from ..schemas import Point2D


def repair_polygon(poly: Optional[Polygon]) -> Optional[Polygon]:
    """Ensures a polygon is topologically valid, non-empty, and singular (not MultiPolygon)."""
    if poly is None or poly.is_empty:
        return None
    if not poly.is_valid:
        try:
            fixed = make_valid(poly)
            if isinstance(fixed, MultiPolygon):
                valid_geoms = [g for g in fixed.geoms if isinstance(g, Polygon) and g.area > 0.01]
                poly = max(valid_geoms, key=lambda p: p.area) if valid_geoms else None
            elif isinstance(fixed, Polygon) and fixed.area > 0.01:
                poly = fixed
            else:
                poly = poly.convex_hull
        except Exception:
            poly = poly.buffer(0)
            if isinstance(poly, MultiPolygon):
                poly = max(poly.geoms, key=lambda p: p.area) if poly.geoms else None

    if poly is not None and not poly.is_empty:
        try:
            poly = shapely.set_precision(poly, 0.001)
        except Exception:
            pass
    return poly


def safe_intersection(g1: Any, g2: Any) -> Optional[Any]:
    """Safely calculates the intersection between two geometries without TopologyExceptions."""
    if g1 is None or g2 is None:
        return None
    if hasattr(g1, "is_empty") and g1.is_empty:
        return g1
    if hasattr(g2, "is_empty") and g2.is_empty:
        return g2

    # Fast path
    try:
        return g1.intersection(g2)
    except Exception:
        pass

    # Precision grid fallback (eliminates floating point side location conflicts)
    try:
        g1_prec = shapely.set_precision(g1, 0.001)
        g2_prec = shapely.set_precision(g2, 0.001)
        return g1_prec.intersection(g2_prec)
    except Exception:
        pass

    # make_valid fallback
    try:
        g1_val = make_valid(g1) if hasattr(g1, "is_valid") and not g1.is_valid else g1
        g2_val = make_valid(g2) if hasattr(g2, "is_valid") and not g2.is_valid else g2
        return g1_val.intersection(g2_val)
    except Exception:
        pass

    # buffer(0) fallback
    try:
        g1_b = g1.buffer(0) if hasattr(g1, "buffer") else g1
        g2_b = g2.buffer(0) if hasattr(g2, "buffer") else g2
        return g1_b.intersection(g2_b)
    except Exception:
        return None


def safe_difference(g1: Any, g2: Any) -> Any:
    """Safely calculates the difference (g1 - g2) without TopologyExceptions."""
    if g1 is None or (hasattr(g1, "is_empty") and g1.is_empty):
        return g1
    if g2 is None or (hasattr(g2, "is_empty") and g2.is_empty):
        return g1

    try:
        return g1.difference(g2)
    except Exception:
        pass

    try:
        g1_prec = shapely.set_precision(g1, 0.001)
        g2_prec = shapely.set_precision(g2, 0.001)
        return g1_prec.difference(g2_prec)
    except Exception:
        pass

    try:
        g1_val = make_valid(g1) if hasattr(g1, "is_valid") and not g1.is_valid else g1
        g2_val = make_valid(g2) if hasattr(g2, "is_valid") and not g2.is_valid else g2
        return g1_val.difference(g2_val)
    except Exception:
        pass

    try:
        g1_b = g1.buffer(0) if hasattr(g1, "buffer") else g1
        g2_b = g2.buffer(0) if hasattr(g2, "buffer") else g2
        return g1_b.difference(g2_b)
    except Exception:
        return g1


def polygon_to_clean_points(poly: Polygon) -> List[Point2D]:
    """Extracts clean, validated Point2D vertices from a Shapely polygon."""
    poly_clean = repair_polygon(poly)
    if poly_clean is None or poly_clean.is_empty:
        return []

    raw_coords = list(poly_clean.exterior.coords)[:-1]
    # Check if rounding causes self-intersection
    test_pts = [(round(c[0], 3), round(c[1], 3)) for c in raw_coords]
    if len(test_pts) >= 3:
        test_poly = Polygon(test_pts)
        if not test_poly.is_valid:
            test_poly = repair_polygon(test_poly)
            if test_poly and not test_poly.is_empty:
                return [Point2D(x=round(c[0], 3), y=round(c[1], 3)) for c in list(test_poly.exterior.coords)[:-1]]

    return [Point2D(x=pt[0], y=pt[1]) for pt in test_pts]
