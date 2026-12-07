"""Unit tests for SchemaDriftCircuitBreaker."""

import datetime

from sia_signal_sync.circuit_breaker import SchemaDriftCircuitBreaker


def test_schema_drift_trips_circuit_immediately():
    cb = SchemaDriftCircuitBreaker(failure_threshold=3, cooldown_seconds=600)
    t0 = datetime.datetime(2026, 12, 6, 12, 0, tzinfo=datetime.timezone.utc)

    ok, missing = cb.validate_schema(
        "lancaster_ne_sales",
        expected_fields=["PID", "SalePrice", "SaleDate"],
        observed_fields=["PID", "SaleDate"],
        now=t0,
    )
    assert ok is False
    assert missing == ["SalePrice"]
    assert cb.get_state("lancaster_ne_sales", now=t0).state == "open"
    assert cb.allow_request("lancaster_ne_sales", now=t0) is False

    # After cooldown expires -> half_open
    t1 = t0 + datetime.timedelta(seconds=601)
    assert cb.allow_request("lancaster_ne_sales", now=t1) is True
    assert cb.get_state("lancaster_ne_sales", now=t1).state == "half_open"

    # Success closes circuit
    cb.record_success("lancaster_ne_sales")
    assert cb.get_state("lancaster_ne_sales", now=t1).state == "closed"


def test_case_insensitive_schema_validation_passes():
    cb = SchemaDriftCircuitBreaker()
    ok, missing = cb.validate_schema(
        "test_conn",
        expected_fields=["PID", "SalePrice"],
        observed_fields=["pid", "saleprice", "OBJECTID"],
    )
    assert ok is True
    assert missing == []


def test_consecutive_http_failures_trip_at_threshold():
    cb = SchemaDriftCircuitBreaker(failure_threshold=2, cooldown_seconds=300)
    cb.record_failure("conn1", "timeout 1")
    assert cb.get_state("conn1").state == "closed"
    cb.record_failure("conn1", "timeout 2")
    assert cb.get_state("conn1").state == "open"
