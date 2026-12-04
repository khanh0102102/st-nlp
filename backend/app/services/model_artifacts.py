from __future__ import annotations

import hashlib
from pathlib import Path


class ArtifactStorageError(ValueError):
    """A registry artifact URI is invalid or cannot be read safely."""


def resolve_artifact_path(uri: str, root_path: Path) -> Path:
    relative = Path(uri)
    if relative.is_absolute() or ".." in relative.parts:
        raise ArtifactStorageError("Artifact URI escapes the model storage root.")
    root = root_path.resolve()
    try:
        target = (root / relative).resolve(strict=True)
    except (OSError, RuntimeError) as exc:
        raise ArtifactStorageError(
            "Model artifact does not exist in private storage."
        ) from exc
    try:
        target.relative_to(root)
    except ValueError as exc:
        raise ArtifactStorageError(
            "Artifact URI escapes the model storage root."
        ) from exc
    if not target.is_file():
        raise ArtifactStorageError("Model artifact does not exist in private storage.")
    return target


def sha256_file(path: Path) -> str:
    digest = hashlib.sha256()
    with path.open("rb") as stream:
        for chunk in iter(lambda: stream.read(1024 * 1024), b""):
            digest.update(chunk)
    return digest.hexdigest()
