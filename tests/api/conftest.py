"""Loads sitecustomize.py once, the way the API pod does, before any test runs.

Run inside the official API image (see tests/run.sh api) so the hook patches the real
upstream classes. On a machine without the upstream packages, only the tests that do not
need them run; the rest are skipped.
"""

import importlib.util
import os
import sys
from pathlib import Path

import pytest

REPO = Path(__file__).resolve().parents[2]
HOOK = REPO / "sitecustomize.py"

# Environment the hook reads at import time.
os.environ["MDS_STANDALONE_AUTH"] = "true"
os.environ.pop("MDS_AUTH_MODE", None)
os.environ.pop("MDS_LOGIN_PASSWORD", None)
os.environ["MASTER_DATA_API_DB_TEST_PROPAGATE"] = "from-master-data"
os.environ["MASTER_DATA_API_DB_TEST_KEEP"] = "from-master-data"
os.environ["COMMON_DB_TEST_KEEP"] = "already-set"

_spec = importlib.util.spec_from_file_location("mds_sitecustomize_under_test", HOOK)
hook_module = importlib.util.module_from_spec(_spec)
sys.modules[_spec.name] = hook_module
_spec.loader.exec_module(hook_module)

try:
    import openg2p_gen2_master_data  # noqa: F401

    HAS_UPSTREAM = True
except ImportError:
    HAS_UPSTREAM = False

needs_upstream = pytest.mark.skipif(
    not HAS_UPSTREAM, reason="needs the openg2p/master-data-api image (run tests/run.sh api)"
)


@pytest.fixture
def hook():
    return hook_module
