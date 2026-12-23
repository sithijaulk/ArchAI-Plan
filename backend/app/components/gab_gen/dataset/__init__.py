"""
Dataset preparation, partitioning, and validation schemas for GABGEN.
Uses PEP 562 lazy imports so standalone Colab training (resplan_loader.py)
does not eagerly require optional evaluation schemas.py.
"""

__all__ = [
    "ExpertRatingScale",
    "ExpertArchitecturalEvaluation",
    "DatasetRecord",
    "DatasetSplitMetadata",
    "SiteGroupedDatasetSplit",
    "DatasetSanityReport",
]


def __getattr__(name: str):
    if name in __all__:
        from . import schemas
        return getattr(schemas, name)
    raise AttributeError(f"module {__name__!r} has no attribute {name!r}")
