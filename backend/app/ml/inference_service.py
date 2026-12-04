from __future__ import annotations

import hmac
import logging
from contextlib import asynccontextmanager
from uuid import UUID

from fastapi import FastAPI, HTTPException, Request
from fastapi.exceptions import RequestValidationError
from pydantic import BaseModel, ConfigDict
from starlette.responses import JSONResponse

from app.core.config import get_settings
from app.infrastructure.database import SessionLocal
from app.ml.inference_runtime import ActiveModelRuntime, InferenceFailure, infer_report

logger = logging.getLogger(__name__)
MAX_REQUEST_BYTES = 4096


class PredictRequest(BaseModel):
    model_config = ConfigDict(extra="forbid")
    report_id: UUID


@asynccontextmanager
async def lifespan(app: FastAPI):
    runtime = ActiveModelRuntime()
    app.state.model_runtime = runtime
    try:
        with SessionLocal() as session:
            runtime.resolve(session)
    except InferenceFailure as exc:
        logger.info("Inference startup model state=%s", exc.code)
    yield


app = FastAPI(
    title="ST-NLP Internal Inference",
    docs_url=None,
    redoc_url=None,
    openapi_url=None,
    lifespan=lifespan,
)


@app.middleware("http")
async def authenticate_and_limit_internal_request(request: Request, call_next):
    if request.url.path != "/internal/v1/predict" or request.method != "POST":
        return await call_next(request)

    configured_token = get_settings().ml_internal_token.get_secret_value()
    authorization = request.headers.get("authorization", "")
    scheme, separator, supplied_token = authorization.partition(" ")
    if (
        not separator
        or scheme.casefold() != "bearer"
        or not configured_token
        or not hmac.compare_digest(supplied_token, configured_token)
    ):
        return JSONResponse(status_code=401, content={"code": "INVALID_INTERNAL_TOKEN"})

    content_length = request.headers.get("content-length")
    if content_length is None:
        return JSONResponse(
            status_code=411, content={"code": "CONTENT_LENGTH_REQUIRED"}
        )
    try:
        request_size = int(content_length)
    except ValueError:
        return JSONResponse(status_code=400, content={"code": "INVALID_CONTENT_LENGTH"})
    if request_size < 0 or request_size > MAX_REQUEST_BYTES:
        return JSONResponse(status_code=413, content={"code": "REQUEST_TOO_LARGE"})
    return await call_next(request)


@app.exception_handler(InferenceFailure)
async def handle_inference_failure(
    _request: Request, exc: InferenceFailure
) -> JSONResponse:
    return JSONResponse(status_code=exc.status_code, content={"code": exc.code})


@app.exception_handler(RequestValidationError)
async def handle_malformed_request(
    _request: Request, _exc: RequestValidationError
) -> JSONResponse:
    return JSONResponse(status_code=422, content={"code": "MALFORMED_REQUEST"})


@app.get("/health/live", include_in_schema=False)
def live() -> dict[str, str]:
    return {"status": "alive"}


@app.get("/health/ready", include_in_schema=False)
def ready(request: Request) -> dict[str, str]:
    try:
        with SessionLocal() as session:
            model = request.app.state.model_runtime.resolve(session)
    except InferenceFailure as exc:
        raise HTTPException(
            status_code=503,
            detail={"status": "not_ready", "code": exc.code},
        ) from None
    return {"status": "ready", "model_family": model.model_family}


@app.post("/internal/v1/predict")
def predict(payload: PredictRequest, request: Request) -> dict[str, object]:
    try:
        with SessionLocal() as session:
            result = infer_report(
                session, request.app.state.model_runtime, payload.report_id
            )
    except InferenceFailure:
        raise
    except Exception:  # noqa: BLE001 - return a sanitized internal service error
        logger.warning("Inference request failed code=INFERENCE_SERVICE_UNAVAILABLE")
        raise InferenceFailure("INFERENCE_SERVICE_UNAVAILABLE") from None
    return {"data": result}
