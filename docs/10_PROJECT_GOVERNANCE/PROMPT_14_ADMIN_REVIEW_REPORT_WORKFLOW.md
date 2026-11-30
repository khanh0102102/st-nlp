# PROMPT 14 — ADMIN REVIEW & REPORT WORKFLOW

**Date:** 2026-11-30  
**Branch:** \`feature/admin-review-workflow\`  
**Base:** merged Prompt 13 main SHA \`46e5298cd095b5fd084e5ea11e8d8b31650d8bae\`.

## 1. Backend workflow audit

The existing \`VALID_WORKFLOW\` state machine is preserved exactly:
- SUBMITTED -> UNDER_REVIEW or REJECTED
- UNDER_REVIEW -> IN_PROGRESS or REJECTED
- IN_PROGRESS -> RESOLVED or REJECTED
- RESOLVED -> CLOSED
- ADMIN-only reopen: RESOLVED -> IN_PROGRESS
- REJECTED -> CLOSED
- CLOSED has no outgoing transition

Report status DB check constraint remains limited to the same six existing values. Roles remain CITIZEN, RECEIVER and ADMIN. Both review/status APIs require RECEIVER or ADMIN; only ADMIN may reopen.

## 2. Review persistence and concurrency

The existing atomic transaction is preserved:
1. \`SELECT FOR UPDATE\` on the report row.
2. Validate category active and prediction/report association.
3. Insert append-only \`PredictionReview\`.
4. Set exact transaction-local review marker.
5. Update \`reports.final_category_id\`.
6. Commit all business writes together; any failure rolls back.

Optimistic review token:
- \`expected_latest_review_id\`
- \`expected_final_category_id\`

Backend compares the supplied snapshot under the report lock. Stale state returns 409 with no write. Concurrent requests using the same snapshot serialize; only one can commit, the other sees 409.

Status optimistic token:
- \`expected_status\`

Backend compares the locked row status before validating the existing workflow transition. A stale status returns 409. A valid state transition still respects the exact matrix above.

No migration was required. PostgreSQL trigger/constraint guards continue to require a matching persisted review row, enforce active staff reviewers and append-only review history. Prediction rows remain immutable and separate.

## 3. Review history and UI

- History API includes reviewer, reviewed_at, CONFIRMED/CORRECTED, previous category, selected category and note, plus the prediction record being reviewed.
- Frontend continues to show prediction/confidence semantics separately from the human decision.
- Review and status requests send the CSRF token and current optimistic preconditions.
- In-flight locks and disabled confirmation controls prevent duplicate submissions.
- Success refreshes detail/history/timeline. HTTP 409 surfaces a conflict message and refreshes the latest state; client does not automatically resubmit stale data.
- Original report content remains read-only.

## 4. Verification plan

PostgreSQL integration coverage includes valid review, Citizen denial, invalid category, cross-report prediction, stale review snapshot, concurrent requests, rollback, review history, append-only persistence, complete workflow state/role matrix, stale status and status rollback. Frontend tests cover precondition payloads, CSRF, confirmation and conflict refresh.

## 5. Final Docker CI evidence

Final tested code/test commit: `98822cea187695c18d890150193039794d10137c`.

- Push workflow [#348](https://github.com/khanh0102102/st-nlp/actions/runs/46370758006): SUCCESS.
- Pull-request workflow [#349](https://github.com/khanh0102102/st-nlp/actions/runs/46370765028): SUCCESS.
- Frontend Docker image: strict type-check and ESLint PASS; 19 test files / 128 tests passed.
- Backend PostgreSQL/API suite: 172 passed, 1 skipped, 10 warnings.
- CPU neural test image: 8 passed.
- Fresh Alembic upgrade, downgrade and re-upgrade, exact 11-category seed verification, ML trainer CLI smoke, Docker Compose startup and frontend/API health, liveness and readiness checks: PASS.
- Tests verify one concurrent review wins (201) while the stale request gets 409; failed review/status transactions roll back; existing Prediction and append-only history remain unchanged.

Automated CI validates the application and PostgreSQL test environment. Manual acceptance with an active production model and real staff accounts remains a separate deployment-level activity. FR-ADM-03 therefore remains PARTIAL until a successful real-model prediction is reviewed in the deployed environment.

