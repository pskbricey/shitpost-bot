"""Slack API pagination, bounded retries, and safe diagnostics."""

from decimal import Decimal
import http.client
import logging
import re
import time
from urllib.error import URLError

from .archive import ArchiveError


LOG = logging.getLogger("slack_archiver")
TRANSIENT = {"internal_error", "service_unavailable", "fatal_error", "request_timeout", "ratelimited"}
SAFE_CODE = re.compile(r"[a-z0-9_]{1,64}")
PAGE_SIZE = 100


class SlackFailure(ArchiveError):
    def __init__(self, method, code, transient=False):
        self.code = code
        self.transient = transient
        super().__init__(f"Slack {method}: {code}")


def retry_delay(header, attempt):
    try:
        return max(0, int(header))
    except (ValueError, TypeError):
        return 2 ** attempt


class Slack:
    def __init__(self, token):
        from slack_sdk import WebClient

        self.web = WebClient(token=token, timeout=35, retry_handlers=[])

    def __call__(self, method, **params):
        from slack_sdk.errors import SlackApiError, SlackRequestError

        for attempt in range(5):
            retry_after = None
            try:
                return getattr(self.web, method)(**params).data
            except SlackApiError as exc:
                response = exc.response
                status = int(response.status_code)
                code = response.get("error") if isinstance(response.data, dict) else None
                if not isinstance(code, str) or not SAFE_CODE.fullmatch(code):
                    code = f"http_{status}" if status != 200 else "invalid_response"
                retry_after = response.headers.get("Retry-After") or response.headers.get("retry-after")
                if isinstance(retry_after, list):
                    retry_after = retry_after[0] if retry_after else None
                failure = SlackFailure(method, code, status == 429 or status >= 500 or code in TRANSIENT)
            except (OSError, URLError, http.client.HTTPException, SlackRequestError):
                failure = SlackFailure(method, "network_error", transient=True)
            if not failure.transient or attempt == 4:
                raise failure from None
            delay = retry_delay(retry_after, attempt)
            LOG.info("%s. Retrying in %ss.", failure, delay)
            time.sleep(delay)


def page(api, method, channel, oldest, cutoff, cursor="", bound=None, parent=None):
    params = {
        "channel": channel, "oldest": oldest, "latest": cutoff,
        "inclusive": True, "limit": PAGE_SIZE,
    }
    if cursor:
        params["cursor"] = cursor
    if parent is not None:
        params.update(ts=parent, oldest=bound or oldest)
    else:
        params["latest"] = bound or cutoff
    result = api(method, **params)
    messages = result.get("messages")
    if not isinstance(messages, list) or any(
        not isinstance(message, dict) or not isinstance(message.get("ts"), str)
        or not re.fullmatch(r"\d{1,12}\.\d{1,6}", message["ts"]) for message in messages
    ):
        raise SlackFailure(method, "invalid_messages")
    next_cursor = (result.get("response_metadata") or {}).get("next_cursor") or ""
    if next_cursor:
        if next_cursor == cursor:
            raise SlackFailure(method, "cursor_did_not_advance")
        return messages, next_cursor, bound, False
    if not result.get("has_more"):
        return messages, "", bound, True
    timestamps = [Decimal(message["ts"]) for message in messages]
    step = Decimal("0.000001")
    if parent is None:
        lower = min(timestamps, default=Decimal(params["latest"])) - step
        advances = bool(timestamps) and lower < Decimal(params["latest"])
    else:
        lower = max(timestamps, default=Decimal(params["oldest"])) + step
        advances = bool(timestamps) and lower > Decimal(params["oldest"])
    if not advances:
        raise SlackFailure(method, "time_pagination_did_not_advance")
    return messages, "", f"{lower:.6f}", False
