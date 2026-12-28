"""
Shared pytest fixtures for testing suite.
"""

import os
import psycopg
import pytest
import urllib.parse


SAFE_TEST_HOSTS = {"localhost", "127.0.0.1"}


# Ensures destructive SQL is only run against a local Postgres instance.
# This is a safety measure to prevent tests from writing to the production database.
def _assert_safe_test_db(url: str) -> None:
    host = urllib.parse.urlparse(url).hostname

    if host not in SAFE_TEST_HOSTS:
        raise RuntimeError(
            f"Refusing to run test SQL against host {host!r}. "
            "SUPABASE_DB_URL must point at a local/CI Postgres container, "
            "never the production database. If you're running locally, "
            "export SUPABASE_DB_URL to your test container's URL before "
            "running pytest and don't rely on .env.local."
        )


def _format_counts(failed: int, passed: int) -> str:
    counts = []

    if failed:
        counts.append(f"❌ **{failed} {'failure' if failed == 1 else 'failures'}**")
    if passed:
        counts.append(f"✅ **{passed} {'pass' if passed == 1 else 'passes'}**")

    return " · ".join([*counts, f"{failed + passed} total"])


# Add a report to the GitHub Actions summary page. Only for CI.
def pytest_terminal_summary(terminalreporter):
    path = os.environ.get("GITHUB_STEP_SUMMARY")

    if not path:
        return

    stats = terminalreporter.stats
    failed = {r.nodeid for r in stats.get("failed", []) + stats.get("error", [])}
    passed = {r.nodeid for r in stats.get("passed", [])} - failed
    failed_files = {nodeid.split("::")[0] for nodeid in failed}
    passed_files = {nodeid.split("::")[0] for nodeid in passed} - failed_files

    with open(path, "a", encoding="utf-8") as f:
        f.write(
            "## Pytest Test Report\n\n### Summary\n\n"
            f"- **Test Files**: {_format_counts(len(failed_files), len(passed_files))}\n"
            f"- **Test Results**: {_format_counts(len(failed), len(passed))}\n"
        )

        if skipped := len(stats.get("skipped", [])):
            f.write(f"- **Other**: {skipped} {'skip' if skipped == 1 else 'skips'}\n")


# Mirrors the real public.etf_holdings schema
CREATE_TABLE_SQL = """
create table if not exists public.etf_holdings (
    id bigint generated always as identity primary key,
    etf_ticker text not null,
    holding_ticker text not null,
    holding_name text not null,
    sector text,
    country text,
    currency text,
    weight numeric not null,
    "timestamp" timestamptz not null default now(),
    unique (etf_ticker, holding_ticker, holding_name)
)
"""

CREATE_TRIGGER_FN_SQL = """
    create or replace function public.set_updated_at()
    returns trigger
    language plpgsql
    set search_path to ''
    as $$
    begin
    new."timestamp" = now();
    return new;
    end;
    $$
"""

CREATE_TRIGGER_SQL = """
    drop trigger if exists trg_etf_holdings_updated_at on public.etf_holdings;
    create trigger trg_etf_holdings_updated_at
    before update on public.etf_holdings
    for each row execute function set_updated_at()
"""


@pytest.fixture
def db():
    """
    Ensure a clean etf_holdings table exists, mirroring the real schema.

    Only requested by upsert tests hitting Postgres.
    normalize() and fetch_*() never opens a connection and doesn't need SUPABASE_DB_URL.
    """
    url = os.environ["SUPABASE_DB_URL"]
    _assert_safe_test_db(url)

    with psycopg.connect(os.environ["SUPABASE_DB_URL"]) as conn:
        conn.execute(CREATE_TABLE_SQL)
        conn.execute(CREATE_TRIGGER_FN_SQL)
        conn.execute(CREATE_TRIGGER_SQL)
        conn.execute("truncate table public.etf_holdings restart identity")
    yield


@pytest.fixture
def fake_response():
    """Factory for a stand-in requests.Response, for monkeypatching _get."""

    class FakeResponse:
        def __init__(self, text=None, content=None, json_data=None):
            self.text = text
            self.content = content
            self._json = json_data

        def json(self):
            return self._json

    return FakeResponse
