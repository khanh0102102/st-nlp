"""Centralized static permission policy for the 12-table baseline.

The baseline has no dynamic roles/permissions table. Resource permissions are
therefore explicitly mapped from the authenticated principal's current roles.
"""
from __future__ import annotations

from app.core.config import get_settings
from app.db.models import User

REPORT_ATTACHMENT_DOWNLOAD = "report.attachment.download"
DATASET_MANAGE = "dataset.manage"
TRAINING_MANAGE = "training.manage"
MODEL_MANAGE = "model.manage"

ROLE_PERMISSIONS: dict[str, frozenset[str]] = {
    "CITIZEN": frozenset(),
    "RECEIVER": frozenset({REPORT_ATTACHMENT_DOWNLOAD}),
    "ADMIN": frozenset({REPORT_ATTACHMENT_DOWNLOAD}),
}


def has_permission(user: User, permission: str) -> bool:
    """Return whether an active principal has a centrally granted permission."""
    if user.account_status != "ACTIVE":
        return False
    if permission == DATASET_MANAGE:
        return bool(set(user.role_codes or []).intersection({"RECEIVER", "ADMIN"})) and (
            user.id in get_settings().dataset_manager_user_ids
        )
    if permission == TRAINING_MANAGE:
        return bool(set(user.role_codes or []).intersection({"RECEIVER", "ADMIN"})) and (
            user.id in get_settings().training_manager_user_ids
        )
    if permission == MODEL_MANAGE:
        return bool(set(user.role_codes or []).intersection({"RECEIVER", "ADMIN"})) and (
            user.id in get_settings().model_manager_user_ids
        )
    return any(
        permission in ROLE_PERMISSIONS.get(role, frozenset())
        for role in set(user.role_codes or [])
    )
