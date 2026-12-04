from functools import lru_cache
from pathlib import Path
from uuid import UUID

from pydantic import Field, SecretStr, field_validator, model_validator
from pydantic_settings import BaseSettings, SettingsConfigDict


class Settings(BaseSettings):
    model_config = SettingsConfigDict(case_sensitive=False, extra="ignore")

    app_name: str = "ST-NLP API"
    app_env: str = "development"
    secret_key: SecretStr = SecretStr(
        "local-only-change-before-any-shared-environment"
    )
    database_url: str = (
        "postgresql+psycopg://stnlp:stnlp_local_only_change_me@db:5432/stnlp"
    )
    cors_origins_csv: str = "http://localhost:8080"
    # Private local volume, mounted only into the API container (never StaticFiles).
    uploads_dir: Path = Path("/data/uploads")
    model_artifacts_dir: Path = Path("/data/model-artifacts")
    audit_log_path: Path = Path("/data/audit/audit-events.jsonl")
    dataset_manager_user_ids_csv: str = ""
    training_manager_user_ids_csv: str = ""
    model_manager_user_ids_csv: str = ""
    dataset_csv_max_file_bytes: int = Field(
        default=5 * 1024 * 1024,
        ge=1024,
        le=50 * 1024 * 1024,
    )
    dataset_csv_max_rows: int = Field(default=10_000, ge=1, le=100_000)
    dataset_csv_preview_rows: int = Field(default=20, ge=1, le=100)
    dataset_csv_max_field_chars: int = Field(default=20_000, ge=1, le=20_000)
    dataset_csv_preview_token_ttl_seconds: int = Field(default=1_800, ge=60, le=3_600)

    @field_validator("dataset_manager_user_ids_csv")
    @classmethod
    def validate_dataset_manager_user_ids_csv(cls, value: str) -> str:
        identifiers: list[str] = []
        for item in value.split(","):
            candidate = item.strip()
            if not candidate:
                continue
            try:
                identifiers.append(str(UUID(candidate)))
            except ValueError as exc:
                raise ValueError("DATASET_MANAGER_USER_IDS_CSV must contain comma-separated UUIDs") from exc
        if len(set(identifiers)) != len(identifiers):
            raise ValueError("DATASET_MANAGER_USER_IDS_CSV must not contain duplicate UUIDs")
        return ",".join(identifiers)

    @property
    def dataset_manager_user_ids(self) -> frozenset[UUID]:
        return frozenset(UUID(item) for item in self.dataset_manager_user_ids_csv.split(",") if item)

    @field_validator("training_manager_user_ids_csv")
    @classmethod
    def validate_training_manager_user_ids_csv(cls, value: str) -> str:
        identifiers: list[str] = []
        for item in value.split(","):
            candidate = item.strip()
            if not candidate:
                continue
            try:
                identifiers.append(str(UUID(candidate)))
            except ValueError as exc:
                raise ValueError("TRAINING_MANAGER_USER_IDS_CSV must contain comma-separated UUIDs") from exc
        if len(set(identifiers)) != len(identifiers):
            raise ValueError("TRAINING_MANAGER_USER_IDS_CSV must not contain duplicate UUIDs")
        return ",".join(identifiers)

    @property
    def training_manager_user_ids(self) -> frozenset[UUID]:
        return frozenset(UUID(item) for item in self.training_manager_user_ids_csv.split(",") if item)

    @field_validator("model_manager_user_ids_csv")
    @classmethod
    def validate_model_manager_user_ids_csv(cls, value: str) -> str:
        identifiers: list[str] = []
        for item in value.split(","):
            candidate = item.strip()
            if not candidate:
                continue
            try:
                identifiers.append(str(UUID(candidate)))
            except ValueError as exc:
                raise ValueError("MODEL_MANAGER_USER_IDS_CSV must contain comma-separated UUIDs") from exc
        if len(set(identifiers)) != len(identifiers):
            raise ValueError("MODEL_MANAGER_USER_IDS_CSV must not contain duplicate UUIDs")
        return ",".join(identifiers)

    @property
    def model_manager_user_ids(self) -> frozenset[UUID]:
        return frozenset(UUID(item) for item in self.model_manager_user_ids_csv.split(",") if item)
    google_client_id: str | None = None
    google_client_secret: SecretStr | None = None
    google_redirect_uri: str | None = None
    ml_service_url: str = ""
    ml_internal_token: SecretStr = SecretStr(
        "local-only-change-ml-internal-token-before-sharing"
    )

    @field_validator("uploads_dir")
    @classmethod
    def uploads_directory_must_be_absolute(cls, value: Path) -> Path:
        if not value.is_absolute():
            raise ValueError("UPLOADS_DIR must be an absolute private filesystem path")
        return value

    @property
    def cors_origins(self) -> list[str]:
        return [
            origin.strip()
            for origin in self.cors_origins_csv.split(",")
            if origin.strip()
        ]

    @property
    def google_oauth_enabled(self) -> bool:
        secret = (
            self.google_client_secret.get_secret_value()
            if self.google_client_secret is not None
            else ""
        )
        return bool(
            self.google_client_id
            and self.google_client_id.strip()
            and secret.strip()
            and self.google_redirect_uri
            and self.google_redirect_uri.strip()
        )

    @model_validator(mode="after")
    def reject_local_secret_outside_development(self) -> "Settings":
        local_secret = "local-only-change-before-any-shared-environment"
        local_ml_token = "local-only-change-ml-internal-token-before-sharing"
        if self.app_env.lower() not in {"development", "test"}:
            if self.secret_key.get_secret_value() == local_secret:
                raise ValueError("SECRET_KEY must be changed outside development/test environments")
            if self.ml_internal_token.get_secret_value() == local_ml_token:
                raise ValueError("ML_INTERNAL_TOKEN must be changed outside development/test environments")
        return self


@lru_cache
def get_settings() -> Settings:
    return Settings()
