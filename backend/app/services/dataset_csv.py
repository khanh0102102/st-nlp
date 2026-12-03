from __future__ import annotations

import csv
import hashlib
import hmac
import io
import re
import time
import unicodedata
from dataclasses import dataclass
from typing import Any
from uuid import UUID

ALLOWED_HEADERS = frozenset(
    {
        "text_content",
        "category_code",
        "split",
        "labeling_status",
        "source_type",
        "source_report_id",
        "source_review_id",
        "label_guideline_version",
    }
)
REQUIRED_HEADERS = frozenset({"text_content"})
_TOKEN_SIGNATURE_RE = re.compile(r"^[0-9a-f]{64}$")


@dataclass(frozen=True)
class ParsedCsvRow:
    line_number: int
    values: dict[str, str]


@dataclass(frozen=True)
class ParsedDatasetCsv:
    filename: str
    encoding: str
    file_sha256: str
    headers: tuple[str, ...]
    rows: tuple[ParsedCsvRow, ...]
    structural_errors: tuple[dict[str, Any], ...]


class DatasetCsvInputError(ValueError):
    def __init__(self, status_code: int, errors: list[dict[str, Any]]) -> None:
        super().__init__("Dataset CSV input is invalid.")
        self.status_code = status_code
        self.errors = errors


def _error(
    code: str,
    message: str,
    *,
    line_number: int | None = None,
    column: str | None = None,
) -> dict[str, Any]:
    return {
        "line_number": line_number,
        "column": column,
        "code": code,
        "message": message,
    }


def _safe_csv_filename(filename: str | None) -> str:
    if not isinstance(filename, str) or not filename.strip():
        raise DatasetCsvInputError(
            422, [_error("FILENAME_REQUIRED", "Tên file CSV không hợp lệ.")]
        )
    candidate = filename.replace("\\", "/").rsplit("/", 1)[-1].strip()
    if (
        not candidate
        or len(candidate) > 255
        or any(ord(char) < 32 or ord(char) == 127 for char in candidate)
        or candidate.casefold() == ".csv"
        or not candidate.casefold().endswith(".csv")
    ):
        raise DatasetCsvInputError(
            415, [_error("CSV_EXTENSION_REQUIRED", "Chỉ chấp nhận file có phần mở rộng .csv.")]
        )
    return candidate


def parse_dataset_csv(
    content: bytes,
    filename: str | None,
    *,
    max_file_bytes: int,
    max_rows: int,
) -> ParsedDatasetCsv:
    """Parse UTF-8 CSV as opaque text. No spreadsheet formulas are evaluated."""
    safe_filename = _safe_csv_filename(filename)
    if not content:
        raise DatasetCsvInputError(422, [_error("EMPTY_FILE", "File CSV rỗng.")])
    if len(content) > max_file_bytes:
        raise DatasetCsvInputError(
            413,
            [_error("FILE_TOO_LARGE", f"File vượt giới hạn {max_file_bytes} byte.")],
        )
    if b"\x00" in content:
        raise DatasetCsvInputError(
            415, [_error("BINARY_CONTENT", "File chứa byte NUL và không phải CSV văn bản hợp lệ.")]
        )

    has_bom = content.startswith(bytes((0xEF, 0xBB, 0xBF)))
    try:
        decoded = content.decode("utf-8-sig", errors="strict")
    except UnicodeDecodeError:
        raise DatasetCsvInputError(
            422,
            [_error("UNSUPPORTED_ENCODING", "Encoding không hợp lệ; chỉ hỗ trợ UTF-8 hoặc UTF-8 có BOM.")],
        ) from None
    if not decoded.strip():
        raise DatasetCsvInputError(422, [_error("EMPTY_FILE", "File CSV không có dữ liệu.")])
    if any(
        unicodedata.category(character) == "Cc"
        and character not in "\r\n\t"
        for character in decoded
    ):
        raise DatasetCsvInputError(
            415,
            [_error("UNSUPPORTED_CONTROL_CHARACTER", "CSV chứa ký tự điều khiển không được hỗ trợ.")],
        )

    reader = csv.reader(io.StringIO(decoded, newline=""), delimiter=",", strict=True)
    try:
        raw_headers = next(reader)
    except StopIteration:
        raise DatasetCsvInputError(422, [_error("HEADER_REQUIRED", "CSV phải có dòng header.")]) from None
    except csv.Error:
        raise DatasetCsvInputError(
            422, [_error("CSV_PARSE_ERROR", "Không thể phân tích dòng header CSV.", line_number=1)]
        ) from None

    if len(raw_headers) > len(ALLOWED_HEADERS):
        raise DatasetCsvInputError(
            422,
            [_error(
                "TOO_MANY_COLUMNS",
                f"CSV không được vượt quá {len(ALLOWED_HEADERS)} cột.",
                line_number=1,
            )],
        )
    headers = tuple(raw_headers)
    structural_errors: list[dict[str, Any]] = []
    for item in headers:
        if len(item) > 64:
            structural_errors.append(
                _error("HEADER_TOO_LONG", "Tên header vượt giới hạn 64 ký tự.", line_number=1)
            )
    if not headers or not any(headers):
        structural_errors.append(_error("HEADER_REQUIRED", "CSV phải có dòng header.", line_number=1))
    duplicates = sorted({item for item in headers if item and headers.count(item) > 1})
    for item in duplicates:
        structural_errors.append(
            _error("DUPLICATE_HEADER", f"Header '{item}' bị lặp.", line_number=1, column=item)
        )
    for item in headers:
        if not item:
            structural_errors.append(
                _error("EMPTY_HEADER", "Tên header không được để trống.", line_number=1)
            )
        elif item not in ALLOWED_HEADERS:
            structural_errors.append(
                _error("UNKNOWN_HEADER", f"Header '{item}' không được hỗ trợ.", line_number=1, column=item)
            )
    for item in sorted(REQUIRED_HEADERS - set(headers)):
        structural_errors.append(
            _error("MISSING_HEADER", f"Thiếu header bắt buộc '{item}'.", line_number=1, column=item)
        )
    if structural_errors:
        raise DatasetCsvInputError(422, structural_errors)

    rows: list[ParsedCsvRow] = []
    row_errors: list[dict[str, Any]] = []
    previous_line = reader.line_num
    try:
        for raw_row in reader:
            line_number = previous_line + 1
            previous_line = reader.line_num
            # A physically blank line is not a record; a row with an empty cell is.
            if raw_row == []:
                continue
            if len(rows) + len(row_errors) >= max_rows:
                raise DatasetCsvInputError(
                    413,
                    [_error("ROW_LIMIT_EXCEEDED", f"CSV vượt giới hạn {max_rows} dòng dữ liệu.", line_number=line_number)],
                )
            if len(raw_row) != len(headers):
                missing_column = headers[len(raw_row)] if len(raw_row) < len(headers) else None
                row_errors.append(
                    _error(
                        "COLUMN_COUNT_MISMATCH",
                        "Số cột của dòng không khớp với header.",
                        line_number=line_number,
                        column=missing_column,
                    )
                )
                continue
            rows.append(ParsedCsvRow(line_number, dict(zip(headers, raw_row, strict=True))))
    except csv.Error:
        raise DatasetCsvInputError(
            422,
            [_error("CSV_PARSE_ERROR", "Cấu trúc CSV không hợp lệ.", line_number=reader.line_num or None)],
        ) from None

    return ParsedDatasetCsv(
        filename=safe_filename,
        encoding="UTF-8 with BOM" if has_bom else "UTF-8",
        file_sha256=hashlib.sha256(content).hexdigest(),
        headers=headers,
        rows=tuple(rows),
        structural_errors=tuple(row_errors),
    )


def dataset_csv_idempotency_key(dataset_id: UUID, file_sha256: str) -> str:
    material = f"stnlp-dataset-csv-v1:{dataset_id}:{file_sha256}".encode("utf-8")
    return hashlib.sha256(material).hexdigest()


def _preview_signature(
    secret_key: str,
    dataset_id: UUID,
    actor_id: UUID,
    version_label: str,
    label_schema_version: str,
    file_sha256: str,
    row_count: int,
    issued_at: int,
) -> str:
    message = "|".join(
        (
            "stnlp-dataset-csv-preview-v1",
            str(dataset_id),
            str(actor_id),
            version_label,
            label_schema_version,
            file_sha256,
            str(row_count),
            str(issued_at),
        )
    )
    return hmac.new(secret_key.encode("utf-8"), message.encode("utf-8"), hashlib.sha256).hexdigest()


def create_dataset_csv_preview_token(
    secret_key: str,
    dataset_id: UUID,
    actor_id: UUID,
    version_label: str,
    label_schema_version: str,
    file_sha256: str,
    row_count: int,
    *,
    issued_at: int | None = None,
) -> str:
    timestamp = int(time.time()) if issued_at is None else int(issued_at)
    signature = _preview_signature(
        secret_key,
        dataset_id,
        actor_id,
        version_label,
        label_schema_version,
        file_sha256,
        row_count,
        timestamp,
    )
    return f"{timestamp}.{signature}"


def verify_dataset_csv_preview_token(
    token: str,
    secret_key: str,
    dataset_id: UUID,
    actor_id: UUID,
    version_label: str,
    label_schema_version: str,
    file_sha256: str,
    row_count: int,
    *,
    ttl_seconds: int,
    now: int | None = None,
) -> bool:
    try:
        timestamp_text, signature = token.split(".", 1)
        issued_at = int(timestamp_text)
    except (AttributeError, TypeError, ValueError):
        return False
    current_time = int(time.time()) if now is None else int(now)
    if (
        not _TOKEN_SIGNATURE_RE.fullmatch(signature)
        or issued_at > current_time + 60
        or current_time - issued_at > ttl_seconds
    ):
        return False
    expected = _preview_signature(
        secret_key,
        dataset_id,
        actor_id,
        version_label,
        label_schema_version,
        file_sha256,
        row_count,
        issued_at,
    )
    return hmac.compare_digest(signature, expected)
