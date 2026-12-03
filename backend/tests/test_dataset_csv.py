from __future__ import annotations

import csv
import hashlib
import io
from uuid import uuid4

import pytest

from app.services.dataset_csv import (
    DatasetCsvInputError,
    create_dataset_csv_preview_token,
    dataset_csv_idempotency_key,
    parse_dataset_csv,
    verify_dataset_csv_preview_token,
)


def _parse(content: bytes, *, max_rows: int = 10, max_file_bytes: int = 1024):
    return parse_dataset_csv(
        content,
        "samples.csv",
        max_file_bytes=max_file_bytes,
        max_rows=max_rows,
    )


def test_parse_utf8_csv_and_utf8_bom_with_physical_line_numbers() -> None:
    text = "text_content,category_code,split\nĐường hỏng,ROAD_BRIDGE_INFRA_DAMAGE,TRAIN\n"
    plain = _parse(text.encode("utf-8"))
    bom = _parse(b"\xef\xbb\xbf" + text.encode("utf-8"))

    assert plain.encoding == "UTF-8"
    assert bom.encoding == "UTF-8 with BOM"
    assert plain.file_sha256 == hashlib.sha256(text.encode("utf-8")).hexdigest()
    assert bom.file_sha256 == hashlib.sha256(bytes((0xEF, 0xBB, 0xBF)) + text.encode("utf-8")).hexdigest()
    assert plain.headers == ("text_content", "category_code", "split")
    assert plain.rows[0].line_number == 2
    assert plain.rows[0].values["text_content"] == "Đường hỏng"


@pytest.mark.parametrize(
    ("content", "code"),
    [
        (b"", "EMPTY_FILE"),
        (b"\xff\xfe\x00\x00", "BINARY_CONTENT"),
        (b"\xff", "UNSUPPORTED_ENCODING"),
        (b"category_code,split\nA,TRAIN\n", "MISSING_HEADER"),
        (b"text_content,text_content\nA,A\n", "DUPLICATE_HEADER"),
        (b"text_content,unknown_column\nA,B\n", "UNKNOWN_HEADER"),
        (
            b"text_content,c1,c2,c3,c4,c5,c6,c7,c8\\nA,1,2,3,4,5,6,7,8\\n",
            "TOO_MANY_COLUMNS",
        ),
        (b" text_content \nA\n", "UNKNOWN_HEADER"),
        (b"text_content\nA\x01B\n", "UNSUPPORTED_CONTROL_CHARACTER"),
    ],
)
def test_parser_rejects_invalid_file_or_headers(content: bytes, code: str) -> None:
    with pytest.raises(DatasetCsvInputError) as caught:
        _parse(content)
    assert any(item["code"] == code for item in caught.value.errors)


def test_parser_rejects_file_and_row_limits() -> None:
    with pytest.raises(DatasetCsvInputError) as file_error:
        _parse(b"text_content\nhello\n", max_file_bytes=5)
    assert file_error.value.status_code == 413
    assert file_error.value.errors[0]["code"] == "FILE_TOO_LARGE"

    with pytest.raises(DatasetCsvInputError) as rows_error:
        _parse(b"text_content\na\nb\n", max_rows=1)
    assert rows_error.value.status_code == 413
    assert rows_error.value.errors[0]["code"] == "ROW_LIMIT_EXCEEDED"


def test_parser_reports_column_count_mismatch_by_line() -> None:
    parsed = _parse(b"text_content,split\nvalid,TRAIN\nmissing-column\n")
    assert len(parsed.rows) == 1
    assert parsed.structural_errors == (
        {
            "line_number": 3,
            "column": "split",
            "code": "COLUMN_COUNT_MISMATCH",
            "message": "Số cột của dòng không khớp với header.",
        },
    )


def test_parser_sanitizes_filename_and_does_not_evaluate_formula_cells() -> None:
    output = io.StringIO(newline="")
    writer = csv.writer(output, lineterminator="\\n")
    writer.writerow(["text_content"])
    writer.writerow(['=HYPERLINK("https://example.invalid","click")'])
    formula_csv = output.getvalue().encode("utf-8")

    parsed = parse_dataset_csv(
        formula_csv,
        r"..\\private\\samples.csv",
        max_file_bytes=1024,
        max_rows=10,
    )
    assert parsed.filename == "samples.csv"
    assert parsed.rows[0].values["text_content"].startswith("=HYPERLINK(")


def test_idempotency_key_and_preview_token_are_bound_to_inputs_and_expiry() -> None:
    dataset_id = uuid4()
    actor_id = uuid4()
    digest = "a" * 64
    key = dataset_csv_idempotency_key(dataset_id, digest)
    assert key == dataset_csv_idempotency_key(dataset_id, digest)
    assert key != dataset_csv_idempotency_key(uuid4(), digest)

    token = create_dataset_csv_preview_token(
        "test-secret",
        dataset_id,
        actor_id,
        "v1",
        "stnlp-11-categories-v1",
        digest,
        5,
        issued_at=100,
    )
    assert verify_dataset_csv_preview_token(
        token,
        "test-secret",
        dataset_id,
        actor_id,
        "v1",
        "stnlp-11-categories-v1",
        digest,
        5,
        ttl_seconds=60,
        now=120,
    )
    assert not verify_dataset_csv_preview_token(
        token,
        "test-secret",
        dataset_id,
        actor_id,
        "v1",
        "stnlp-11-categories-v1",
        digest,
        6,
        ttl_seconds=60,
        now=120,
    )
    assert not verify_dataset_csv_preview_token(
        token,
        "test-secret",
        dataset_id,
        actor_id,
        "v1",
        "stnlp-11-categories-v1",
        digest,
        5,
        ttl_seconds=60,
        now=161,
    )



def test_csv_optional_values_use_explicit_null_marker_without_rewriting_values() -> None:
    from app.api.datasets import _csv_optional_value

    assert _csv_optional_value("") is None
    assert _csv_optional_value(r"\N") is None
    assert _csv_optional_value("   ") is None
    assert _csv_optional_value("TRAIN") == "TRAIN"
    assert _csv_optional_value("TRAIN ") == "TRAIN "
