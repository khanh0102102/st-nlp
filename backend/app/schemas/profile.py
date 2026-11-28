from __future__ import annotations

from urllib.parse import urlsplit
from uuid import UUID

from pydantic import BaseModel, ConfigDict, EmailStr, Field, field_validator, model_validator


def normalize_display_name(value: str | None) -> str | None:
    if value is None:
        return None
    normalized = value.strip()
    if not normalized:
        raise ValueError("Display name must not be empty.")
    if len(normalized) > 150:
        raise ValueError("Display name must be at most 150 characters.")
    if any(ord(character) < 32 or ord(character) == 127 for character in normalized):
        raise ValueError("Display name contains unsupported control characters.")
    return normalized


def normalize_avatar_url(value: str | None) -> str | None:
    if value is None:
        return None
    normalized = value.strip()
    if not normalized:
        raise ValueError("Avatar URL must not be empty; use null to clear it.")
    if len(normalized) > 2048:
        raise ValueError("Avatar URL must be at most 2048 characters.")
    if any(ord(character) < 32 or ord(character) == 127 for character in normalized):
        raise ValueError("Avatar URL contains unsupported control characters.")

    try:
        parsed = urlsplit(normalized)
        hostname = parsed.hostname
        # Avatar links are externally loaded by the client. Require HTTPS and
        # reject user-info URLs so credentials can never be embedded in a link.
        if (
            parsed.scheme.casefold() != "https"
            or not hostname
            or parsed.username is not None
            or parsed.password is not None
            or parsed.fragment
        ):
            raise ValueError
        parsed.port  # Accessing port also validates malformed port values.
    except ValueError:
        raise ValueError("Avatar URL must be a valid HTTPS URL without credentials or fragments.") from None

    return normalized


class CitizenProfilePatch(BaseModel):
    """Only user-editable profile properties; identity and authorization are server-managed."""

    model_config = ConfigDict(extra="forbid")

    display_name: str | None = Field(default=None, max_length=150)
    avatar_url: str | None = Field(default=None, max_length=2048)

    @field_validator("display_name")
    @classmethod
    def validate_display_name(cls, value: str | None) -> str | None:
        return normalize_display_name(value)

    @field_validator("avatar_url")
    @classmethod
    def validate_avatar_url(cls, value: str | None) -> str | None:
        return normalize_avatar_url(value)

    @model_validator(mode="after")
    def require_at_least_one_field(self) -> "CitizenProfilePatch":
        if not self.model_fields_set:
            raise ValueError("At least one editable profile field is required.")
        return self


class CitizenProfileData(BaseModel):
    id: UUID
    email: EmailStr | None
    display_name: str | None = Field(default=None, max_length=150)
    avatar_url: str | None = Field(default=None, max_length=2048)

    @field_validator("display_name")
    @classmethod
    def validate_display_name(cls, value: str | None) -> str | None:
        return normalize_display_name(value)

    @field_validator("avatar_url")
    @classmethod
    def validate_avatar_url(cls, value: str | None) -> str | None:
        return normalize_avatar_url(value)


class CitizenProfileResponse(BaseModel):
    data: CitizenProfileData
    meta: dict[str, bool]
