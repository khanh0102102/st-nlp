from __future__ import annotations

from datetime import datetime, timezone
from uuid import uuid4

import pytest
from fastapi.testclient import TestClient
from sqlalchemy import select
from sqlalchemy.orm import Session

from app.api.dependencies import get_current_user, get_db
from app.db.models import IncidentCategory, Report, User
from app.infrastructure.database import engine
from app.main import app


@pytest.fixture
def db_session():
    with engine.connect() as connection:
        outer_transaction = connection.begin()
        session = Session(
            bind=connection,
            autoflush=False,
            expire_on_commit=False,
            join_transaction_mode="create_savepoint",
        )
        try:
            yield session
        finally:
            session.close()
            if outer_transaction.is_active:
                outer_transaction.rollback()


def _user(session: Session, role: str) -> User:
    user = User(
        email=f"admin-map-{role.lower()}-{uuid4().hex}@example.test",
        display_name=f"{role.title()} map test",
        role_codes=[role],
        account_status="ACTIVE",
    )
    session.add(user)
    session.flush()
    return user


def _report(
    session: Session,
    owner: User,
    content: str,
    *,
    created_at: datetime,
    status_value: str = "SUBMITTED",
    category: IncidentCategory | None = None,
    latitude: float | None = 15.123456,
    longitude: float | None = 108.234567,
) -> Report:
    report = Report(
        user_id=owner.id,
        raw_content=content,
        status=status_value,
        address="Private address must not be returned",
        latitude=latitude,
        longitude=longitude,
        final_category_id=category.id if category else None,
        created_at=created_at,
    )
    session.add(report)
    session.flush()
    return report


def _override(session: Session, principal: User) -> dict:
    previous = app.dependency_overrides.copy()

    def override_db():
        yield session

    app.dependency_overrides[get_db] = override_db
    app.dependency_overrides[get_current_user] = lambda: principal
    return previous


def _restore(previous: dict) -> None:
    app.dependency_overrides.clear()
    app.dependency_overrides.update(previous)


def test_admin_map_returns_only_valid_coordinate_points_and_minimal_data(
    db_session: Session,
) -> None:
    receiver = _user(db_session, "RECEIVER")
    citizen = _user(db_session, "CITIZEN")
    category = db_session.scalar(
        select(IncidentCategory).where(IncidentCategory.is_active.is_(True))
    )
    assert category is not None
    report = _report(
        db_session,
        citizen,
        "  Ổ gà lớn   trên đường Nguyễn Huệ.  ",
        created_at=datetime(2026, 11, 15, 8, 0, tzinfo=timezone.utc),
        category=category,
        status_value="UNDER_REVIEW",
        latitude=15.123456,
        longitude=108.234567,
    )
    _report(
        db_session,
        citizen,
        "Phản ánh không có vị trí.",
        created_at=datetime(2026, 11, 16, 8, 0, tzinfo=timezone.utc),
        latitude=None,
        longitude=None,
    )
    long_report = _report(
        db_session,
        citizen,
        "Nội dung dài " + ("đường hư hỏng " * 30),
        created_at=datetime(2026, 11, 17, 8, 0, tzinfo=timezone.utc),
    )

    previous = _override(db_session, receiver)
    try:
        with TestClient(app) as client:
            response = client.get("/api/v1/admin/map/reports")
    finally:
        _restore(previous)

    assert response.status_code == 200
    body = response.json()
    assert body["meta"] == {"page": 1, "page_size": 50, "total": 2}
    rows = {row["id"]: row for row in body["data"]}
    assert set(rows) == {str(report.id), str(long_report.id)}

    point = rows[str(report.id)]
    assert point == {
        "id": str(report.id),
        "summary": "Ổ gà lớn trên đường Nguyễn Huệ.",
        "category": {
            "id": str(category.id),
            "category_code": category.category_code,
            "category_name": category.category_name,
            "sort_order": category.sort_order,
        },
        "status": "UNDER_REVIEW",
        "submitted_at": report.submitted_at.isoformat(),
        "latitude": 15.123456,
        "longitude": 108.234567,
    }
    assert len(rows[str(long_report.id)]["summary"]) <= 180
    assert "user_id" not in response.text
    assert "address" not in response.text
    assert "Private address" not in response.text
    assert "raw_content" not in response.text


def test_admin_map_applies_status_category_and_utc_date_filters(
    db_session: Session,
) -> None:
    receiver = _user(db_session, "RECEIVER")
    citizen = _user(db_session, "CITIZEN")
    categories = db_session.scalars(
        select(IncidentCategory)
        .where(IncidentCategory.is_active.is_(True))
        .order_by(IncidentCategory.sort_order)
    ).all()
    assert len(categories) == 11
    expected = _report(
        db_session,
        citizen,
        "Expected map point",
        created_at=datetime(2026, 11, 10, 23, 59, 59, tzinfo=timezone.utc),
        status_value="IN_PROGRESS",
        category=categories[0],
    )
    _report(
        db_session,
        citizen,
        "Wrong status",
        created_at=datetime(2026, 11, 10, 12, 0, tzinfo=timezone.utc),
        status_value="SUBMITTED",
        category=categories[0],
    )
    _report(
        db_session,
        citizen,
        "Wrong category",
        created_at=datetime(2026, 11, 10, 12, 0, tzinfo=timezone.utc),
        status_value="IN_PROGRESS",
        category=categories[1],
    )
    _report(
        db_session,
        citizen,
        "Outside selected date",
        created_at=datetime(2026, 11, 11, 0, 0, tzinfo=timezone.utc),
        status_value="IN_PROGRESS",
        category=categories[0],
    )

    previous = _override(db_session, receiver)
    try:
        with TestClient(app) as client:
            response = client.get(
                "/api/v1/admin/map/reports",
                params={
                    "status": "IN_PROGRESS",
                    "category_code": categories[0].category_code,
                    "created_from": "2026-11-10",
                    "created_to": "2026-11-10",
                },
            )
    finally:
        _restore(previous)

    assert response.status_code == 200
    assert [row["id"] for row in response.json()["data"]] == [str(expected.id)]
    assert response.json()["meta"]["total"] == 1


def test_admin_map_paginates_and_caps_page_size(
    db_session: Session,
) -> None:
    receiver = _user(db_session, "RECEIVER")
    citizen = _user(db_session, "CITIZEN")
    created_at = datetime(2026, 11, 20, 8, 0, tzinfo=timezone.utc)
    for index in range(3):
        _report(db_session, citizen, f"Report {index}", created_at=created_at)

    previous = _override(db_session, receiver)
    try:
        with TestClient(app) as client:
            first = client.get("/api/v1/admin/map/reports?page=1&page_size=1")
            second = client.get("/api/v1/admin/map/reports?page=2&page_size=1")
            too_large = client.get(
                "/api/v1/admin/map/reports?page=1&page_size=101"
            )
    finally:
        _restore(previous)

    assert first.status_code == 200
    assert second.status_code == 200
    assert first.json()["meta"] == {"page": 1, "page_size": 1, "total": 3}
    assert second.json()["meta"] == {"page": 2, "page_size": 1, "total": 3}
    assert first.json()["data"][0]["id"] != second.json()["data"][0]["id"]
    assert too_large.status_code == 422


def test_admin_map_rejects_invalid_filters(db_session: Session) -> None:
    receiver = _user(db_session, "RECEIVER")
    previous = _override(db_session, receiver)
    try:
        with TestClient(app) as client:
            invalid_status = client.get(
                "/api/v1/admin/map/reports?status=UNKNOWN"
            )
            invalid_category = client.get(
                "/api/v1/admin/map/reports?category_code=UNKNOWN"
            )
            invalid_dates = client.get(
                "/api/v1/admin/map/reports?created_from=2026-11-20&created_to=2026-11-01"
            )
    finally:
        _restore(previous)

    assert invalid_status.status_code == 422
    assert invalid_category.status_code == 422
    assert invalid_dates.status_code == 422


def test_citizen_cannot_read_admin_map_and_anonymous_is_unauthorized(
    db_session: Session,
) -> None:
    citizen = _user(db_session, "CITIZEN")
    previous = _override(db_session, citizen)
    try:
        with TestClient(app) as client:
            forbidden = client.get("/api/v1/admin/map/reports")
    finally:
        _restore(previous)

    assert forbidden.status_code == 403
    with TestClient(app) as client:
        anonymous = client.get("/api/v1/admin/map/reports")
    assert anonymous.status_code == 401
