import pytest
from fastapi import HTTPException

from app.api.attachments import ALLOWED_IMAGE_TYPES, _safe_filename, _verified_image_mime
from app.api.reports import VALID_WORKFLOW
from app.core.permissions import REPORT_ATTACHMENT_DOWNLOAD, has_permission
from app.db.models import User


def test_image_magic_bytes_are_verified_not_taken_from_client_header() -> None:
    assert _verified_image_mime(b"\xff\xd8\xffpayload") == "image/jpeg"
    assert _verified_image_mime(b"\x89PNG\r\n\x1a\npayload") == "image/png"
    assert _verified_image_mime(b"RIFFxxxxWEBPpayload") == "image/webp"
    assert _verified_image_mime(b"not really an image") is None


def test_safe_filename_replaces_unsafe_names_and_enforces_extension() -> None:
    with pytest.raises(HTTPException) as exc:
        _safe_filename("../../secret.exe", "image/png")
    assert exc.value.status_code == 415
    assert _safe_filename("road photo.png", "image/png") == "road_photo.png"
    assert _safe_filename(r"..\\nested\\road.PNG", "image/png") == "road.PNG"
    with pytest.raises(HTTPException):
        _safe_filename("road.jpg", "image/png")
    assert set(ALLOWED_IMAGE_TYPES) == {"image/jpeg", "image/png", "image/webp"}


def test_report_workflow_has_terminal_closed_state() -> None:
    assert VALID_WORKFLOW["SUBMITTED"] == {"UNDER_REVIEW", "REJECTED"}
    assert VALID_WORKFLOW["RESOLVED"] == {"CLOSED"}
    assert VALID_WORKFLOW["CLOSED"] == set()



def test_attachment_download_permission_is_explicitly_staff_only() -> None:
    citizen = User(role_codes=["CITIZEN"], account_status="ACTIVE")
    receiver = User(role_codes=["RECEIVER"], account_status="ACTIVE")
    admin = User(role_codes=["ADMIN"], account_status="ACTIVE")
    suspended_admin = User(role_codes=["ADMIN"], account_status="SUSPENDED")

    assert not has_permission(citizen, REPORT_ATTACHMENT_DOWNLOAD)
    assert has_permission(receiver, REPORT_ATTACHMENT_DOWNLOAD)
    assert has_permission(admin, REPORT_ATTACHMENT_DOWNLOAD)
    assert not has_permission(suspended_admin, REPORT_ATTACHMENT_DOWNLOAD)
