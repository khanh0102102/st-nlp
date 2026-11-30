from __future__ import annotations

from datetime import date, datetime, time, timedelta, timezone
from typing import Collection

from fastapi import HTTPException
from sqlalchemy import desc, func, select
from sqlalchemy.orm import Session

from app.db.models import IncidentCategory, Prediction, PredictionReview, Report


def filtered_reports_query(
    session: Session,
    *,
    workflow_statuses: Collection[str],
    status: str | None = None,
    category_code: str | None = None,
    created_from: date | None = None,
    created_to: date | None = None,
):
    """Build the one canonical report scope used by every dashboard aggregate.

    Date-only values follow UTC calendar-day semantics and are represented by
    a half-open [start, end) interval. Invalid supplied filters fail loudly.
    """
    if status is not None and status not in workflow_statuses:
        raise HTTPException(status_code=422, detail="Invalid report status filter.")

    category_id = None
    if category_code is not None:
        category_id = session.scalar(
            select(IncidentCategory.id).where(
                IncidentCategory.category_code == category_code,
                IncidentCategory.is_active.is_(True),
            )
        )
        if category_id is None:
            raise HTTPException(status_code=422, detail="Unknown or inactive category code.")

    if created_from is not None and created_to is not None and created_from > created_to:
        raise HTTPException(
            status_code=422,
            detail="created_from must be on or before created_to.",
        )

    predicates = []
    if status is not None:
        predicates.append(Report.status == status)
    if category_id is not None:
        predicates.append(Report.final_category_id == category_id)
    if created_from is not None:
        lower_bound = datetime.combine(
            created_from, time.min, tzinfo=timezone.utc
        )
        predicates.append(Report.created_at >= lower_bound)
    if created_to is not None:
        try:
            upper_date = created_to + timedelta(days=1)
        except OverflowError:
            raise HTTPException(
                status_code=422,
                detail="created_to is outside the supported calendar range.",
            ) from None
        upper_bound = datetime.combine(
            upper_date, time.min, tzinfo=timezone.utc
        )
        predicates.append(Report.created_at < upper_bound)

    return select(
        Report.id.label("id"),
        Report.status.label("status"),
        Report.final_category_id.label("final_category_id"),
    ).where(*predicates)


def count_pending_reviews(
    session: Session,
    filtered_reports,
) -> int:
    """Count latest predictions that request review and lack that exact review.

    The ordering matches the Admin Report API: created_at DESC, then id DESC.
    PredictionReview is tied to a prediction and report by its composite FK.
    No prediction or review history row is mutated by this read query.
    """
    latest_predictions = (
        select(
            Prediction.id.label("prediction_id"),
            Prediction.report_id.label("report_id"),
            Prediction.needs_review.label("needs_review"),
            func.row_number()
            .over(
                partition_by=Prediction.report_id,
                order_by=(desc(Prediction.created_at), desc(Prediction.id)),
            )
            .label("prediction_rank"),
        )
        .join(filtered_reports, filtered_reports.c.id == Prediction.report_id)
        .subquery("dashboard_latest_predictions")
    )

    exact_review_exists = (
        select(PredictionReview.id)
        .where(
            PredictionReview.prediction_id == latest_predictions.c.prediction_id,
            PredictionReview.report_id == latest_predictions.c.report_id,
        )
        .exists()
    )

    pending = select(func.count()).select_from(latest_predictions).where(
        latest_predictions.c.prediction_rank == 1,
        latest_predictions.c.needs_review.is_(True),
        ~exact_review_exists,
    )
    return int(session.scalar(pending) or 0)


def dashboard_summary(
    session: Session,
    filtered_reports,
    *,
    workflow_statuses: Collection[str],
) -> dict:
    """Aggregate KPI and report workflow counts over the shared report scope."""
    total_reports = int(
        session.scalar(
            select(func.count()).select_from(filtered_reports)
        ) or 0
    )
    status_counts = {status: 0 for status in workflow_statuses}
    status_rows = session.execute(
        select(
            filtered_reports.c.status,
            func.count(filtered_reports.c.id),
        ).group_by(filtered_reports.c.status)
    ).all()
    status_counts.update({status: int(count) for status, count in status_rows})

    return {
        "total_reports": total_reports,
        "pending_reviews": count_pending_reviews(session, filtered_reports),
        "status_counts": status_counts,
    }


def dashboard_category_metrics(
    session: Session,
    filtered_reports,
) -> list[dict]:
    """Return all active catalog rows, including rows with zero matching reports."""
    rows = session.execute(
        select(
            IncidentCategory,
            func.count(filtered_reports.c.id).label("report_count"),
        )
        .outerjoin(
            filtered_reports,
            filtered_reports.c.final_category_id == IncidentCategory.id,
        )
        .where(IncidentCategory.is_active.is_(True))
        .group_by(IncidentCategory.id)
        .order_by(IncidentCategory.sort_order)
    ).all()

    return [
        {
            "id": str(category.id),
            "category_code": category.category_code,
            "category_name": category.category_name,
            "sort_order": category.sort_order,
            "report_count": int(report_count),
        }
        for category, report_count in rows
    ]
