from datetime import date

from fastapi import APIRouter, Depends, Query
from pydantic import BaseModel
from sqlalchemy import select
from sqlalchemy.orm import Session

from app.api.dependencies import get_db, require_roles
from app.api.reports import VALID_WORKFLOW, _category_payload
from app.db.models import IncidentCategory, User
from app.services.dashboard import (
    dashboard_category_metrics,
    dashboard_summary,
    filtered_reports_query,
)

router = APIRouter(prefix="/api/v1/admin", tags=["admin dashboard"])


class DashboardFilters(BaseModel):
    status: str | None = None
    category_code: str | None = None
    created_from: date | None = None
    created_to: date | None = None


def get_dashboard_filters(
    status: str | None = Query(default=None),
    category_code: str | None = Query(default=None),
    created_from: date | None = Query(default=None),
    created_to: date | None = Query(default=None),
) -> DashboardFilters:
    return DashboardFilters(
        status=status,
        category_code=category_code,
        created_from=created_from,
        created_to=created_to,
    )


def _filtered_reports(session: Session, filters: DashboardFilters):
    return filtered_reports_query(
        session,
        workflow_statuses=VALID_WORKFLOW.keys(),
        status=filters.status,
        category_code=filters.category_code,
        created_from=filters.created_from,
        created_to=filters.created_to,
    ).subquery("dashboard_filtered_reports")


@router.get("/categories")
def list_admin_categories(
    session: Session = Depends(get_db),
    staff: User = Depends(require_roles("RECEIVER", "ADMIN")),
):
    rows = session.scalars(
        select(IncidentCategory)
        .where(IncidentCategory.is_active.is_(True))
        .order_by(IncidentCategory.sort_order)
    ).all()
    return {"data": [_category_payload(row) for row in rows]}


@router.get("/dashboard/summary")
def dashboard_summary_endpoint(
    filters: DashboardFilters = Depends(get_dashboard_filters),
    session: Session = Depends(get_db),
    staff: User = Depends(require_roles("RECEIVER", "ADMIN")),
):
    filtered_reports = _filtered_reports(session, filters)
    return {
        "data": dashboard_summary(
            session,
            filtered_reports,
            workflow_statuses=VALID_WORKFLOW.keys(),
        )
    }


@router.get("/dashboard/categories")
def dashboard_categories_endpoint(
    filters: DashboardFilters = Depends(get_dashboard_filters),
    session: Session = Depends(get_db),
    staff: User = Depends(require_roles("RECEIVER", "ADMIN")),
):
    filtered_reports = _filtered_reports(session, filters)
    return {"data": dashboard_category_metrics(session, filtered_reports)}
