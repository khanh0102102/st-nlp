from __future__ import annotations

import math
import threading
import time
from collections import defaultdict, deque


class InMemoryRateLimiter:
    """Small per-process IP limiter; persistent account lockout lives in PostgreSQL."""

    def __init__(self) -> None:
        self._attempts: dict[str, deque[float]] = defaultdict(deque)
        self._lock = threading.Lock()

    def check_and_record(
        self,
        key: str,
        *,
        limit: int = 20,
        window_seconds: int = 900,
    ) -> int | None:
        now = time.monotonic()
        cutoff = now - window_seconds
        with self._lock:
            attempts = self._attempts[key]
            while attempts and attempts[0] <= cutoff:
                attempts.popleft()
            if len(self._attempts) > 10_000:
                for stale_key, stale_attempts in list(self._attempts.items()):
                    if not stale_attempts or stale_attempts[-1] <= cutoff:
                        self._attempts.pop(stale_key, None)
            if len(attempts) >= limit:
                return max(1, math.ceil(window_seconds - (now - attempts[0])))
            attempts.append(now)
            return None

    def reset(self, key: str) -> None:
        with self._lock:
            self._attempts.pop(key, None)

    def clear(self) -> None:
        """Test/support hook; does not modify persisted account lockout metadata."""
        with self._lock:
            self._attempts.clear()


login_rate_limiter = InMemoryRateLimiter()
