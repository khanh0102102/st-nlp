"""Centralized static permission policy for the 12-table baseline.

The baseline has no dynamic roles/permissions table. Resource permissions are
therefore explicitly mapped from the authenticated principal's current roles.
"""
from __future__ import annotations

from app.core.config import get_settings
from app.db.models import User

REPORT_ATTACHMENT_DOWNLOAD = "report.attachment.download"
DATASET_MANAGE = "dataset.manage"

ROLE_PERMISSIONS: dict[str, frozenset[str]] = {
    "CITIZEN": frozenset(),
    "RECEIVER": frozenset({REPORT_ATTACHMENT_DOWNLOAD}),
    "ADMIN": frozenset({REPORT_ATTACHMENT_DOWNLOAD}),
}


def has_permission(user: User, permission: str) -> bool:
    """Return whether an active principal has an explicit centrally granted permission."""
    if user.account_status != "ACTIVE":
        return False

    roles = set(user.role_codes or [])
    if permission == DATASET_MANAGE:
        # No permissions table exists in the 12-table baseline. Grant Dataset
        # access only to explicitly configured staff principals; ADMIN alone
        # must not imply AI/Data Manager access.
        return bool(roles.intersection({"RECEIVER", "ADMIN"})) and (
            user.id in get_settings().dataset_manager_user_ids
        )

    return any(
        permission in ROLE_PERMISSIONS.get(role, frozenset())
        for role in roles
    )
