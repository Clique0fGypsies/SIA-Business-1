"""Schema-drift detector and circuit breaker for public GIS / EDGAR connectors."""

from __future__ import annotations

import datetime
from dataclasses import dataclass, field
from typing import Dict, Iterable, List, Optional, Set, Tuple


@dataclass
class CircuitState:
    connector_id: str
    state: str = "closed"  # closed | open | half_open
    consecutive_failures: int = 0
    last_failure_at: Optional[datetime.datetime] = None
    opened_until: Optional[datetime.datetime] = None
    last_error: Optional[str] = None


class SchemaDriftCircuitBreaker:
    """
    Monitors upstream ArcGIS/EDGAR connector schemas and HTTP health.
    - Detects missing required fields (`schema_drift`) before parsing begins.
    - Trips circuit to `open` after `failure_threshold` consecutive failures or
      immediately on severe schema drift, preventing corrupted rows from entering
      `sia_daily_sales` or `sia_signals`.
    - Supports `half_open` probe after `cooldown_seconds`.
    """

    def __init__(
        self,
        failure_threshold: int = 3,
        cooldown_seconds: int = 1800,
        trip_immediately_on_drift: bool = True,
    ) -> None:
        self.failure_threshold = failure_threshold
        self.cooldown_seconds = cooldown_seconds
        self.trip_immediately_on_drift = trip_immediately_on_drift
        self._circuits: Dict[str, CircuitState] = {}

    def get_state(self, connector_id: str, now: Optional[datetime.datetime] = None) -> CircuitState:
        now = now or datetime.datetime.now(datetime.timezone.utc)
        cs = self._circuits.setdefault(connector_id, CircuitState(connector_id=connector_id))
        if cs.state == "open" and cs.opened_until and now >= cs.opened_until:
            cs.state = "half_open"
        return cs

    def allow_request(self, connector_id: str, now: Optional[datetime.datetime] = None) -> bool:
        cs = self.get_state(connector_id, now=now)
        return cs.state in ("closed", "half_open")

    def validate_schema(
        self,
        connector_id: str,
        expected_fields: Iterable[str],
        observed_fields: Iterable[str],
        now: Optional[datetime.datetime] = None,
    ) -> Tuple[bool, List[str]]:
        """
        Case-insensitive comparison of required fields against observed layer schema.
        Returns `(is_valid, missing_fields)`.
        """
        expected_list = list(expected_fields)
        observed_lower: Set[str] = {f.lower() for f in observed_fields}
        missing = [f for f in expected_list if f.lower() not in observed_lower]
        if missing:
            self.record_failure(
                connector_id,
                error=f"Schema drift: missing required fields {missing}",
                is_schema_drift=True,
                now=now,
            )
            return False, missing
        return True, []

    def record_success(self, connector_id: str) -> CircuitState:
        cs = self._circuits.setdefault(connector_id, CircuitState(connector_id=connector_id))
        cs.state = "closed"
        cs.consecutive_failures = 0
        cs.opened_until = None
        cs.last_error = None
        return cs

    def record_failure(
        self,
        connector_id: str,
        error: str,
        is_schema_drift: bool = False,
        now: Optional[datetime.datetime] = None,
    ) -> CircuitState:
        now = now or datetime.datetime.now(datetime.timezone.utc)
        cs = self._circuits.setdefault(connector_id, CircuitState(connector_id=connector_id))
        cs.consecutive_failures += 1
        cs.last_failure_at = now
        cs.last_error = error
        if (is_schema_drift and self.trip_immediately_on_drift) or (
            cs.consecutive_failures >= self.failure_threshold
        ):
            cs.state = "open"
            cs.opened_until = now + datetime.timedelta(seconds=self.cooldown_seconds)
        return cs
