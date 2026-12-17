"""Offline deployment regressions using mocked HTTP responses, never live credentials."""

import json
import sys
import unittest
from pathlib import Path
from types import SimpleNamespace
from unittest.mock import Mock, patch

sys.path.insert(0, str(Path(__file__).resolve().parents[1] / "deploy"))
import deploy


def response(status=200, body=None, headers=None):
    result = deploy.requests.Response()
    result.status_code = status
    result._content = json.dumps(body or {}).encode()
    result.headers.update(headers or {})
    return result


class DeploymentTests(unittest.TestCase):
    def setUp(self):
        self.sleep = patch.object(deploy.time, "sleep")
        self.sleep.start()
        self.addCleanup(self.sleep.stop)

    def client(self):
        with patch.object(deploy, "AzureCliCredential"):
            client = deploy.Fabric(None)
        client.token = Mock(return_value="test-token")
        return client

    def test_reads_retry_but_ambiguous_writes_do_not(self):
        client = self.client()
        with patch.object(deploy.requests, "request", side_effect=[response(503), response()]) as http:
            client.request("GET", "https://example.test/items")
            self.assertEqual(http.call_count, 2)
        for error in (response(503), deploy.requests.ConnectionError("connection lost"),
                      deploy.requests.Timeout("timed out")):
            with self.subTest(error=type(error).__name__):
                with patch.object(deploy.requests, "request", side_effect=[error, response()]) as http:
                    with self.assertRaises(deploy.DeployError):
                        client.request("POST", "https://example.test/items", json={})
                    self.assertEqual(http.call_count, 1)

    def test_throttled_write_retries(self):
        with patch.object(deploy.requests, "request", side_effect=[response(429), response(201)]) as http:
            self.assertEqual(self.client().request("POST", "https://example.test/items").status_code, 201)
            self.assertEqual(http.call_count, 2)

    def test_missing_operation_receipt_is_not_success(self):
        with self.assertRaisesRegex(deploy.DeployError, "Completion is unknown"):
            self.client().wait(response(202), "Creating notebook")

    def test_operation_failure_and_operation_id_fallback(self):
        client = self.client()
        client.request = Mock(side_effect=[
            response(body={"status": "Running"}),
            response(body={"status": "Failed", "error": {"message": "invalid definition"}}),
        ])
        with self.assertRaisesRegex(deploy.DeployError, "invalid definition"):
            client.wait(response(202, headers={"x-ms-operation-id": "operation"}), "Creating notebook")
        self.assertEqual(client.request.call_args.args[1], f"{deploy.FABRIC_API}/operations/operation")

    def test_readiness_does_not_retry_permanent_or_uncertain_errors(self):
        for status in (400, 401, 403, 409, 500, None):
            with self.subTest(status=status):
                action = Mock(side_effect=deploy.DeployError("failed", status))
                with self.assertRaises(deploy.DeployError):
                    deploy.retry(action, "Item")
                action.assert_called_once()
        action = Mock(side_effect=[deploy.DeployError("not found yet", 404), "ready"])
        self.assertEqual(deploy.retry(action, "Item"), "ready")

    def test_refresh_ignores_an_unrelated_success(self):
        fabric = Mock()
        fabric.request.side_effect = [
            response(202, headers={"Location": "https://example.test/refreshes/current"}),
            response(body={"value": [{"requestId": "old", "status": "Completed"}]}),
            response(body={"value": [
                {"requestId": "old", "status": "Completed"},
                {"requestId": "current", "status": "Failed", "serviceExceptionJson": "bad model"},
            ]}),
        ]
        with self.assertRaisesRegex(deploy.DeployError, "bad model"):
            deploy.refresh_model(fabric, "workspace", "model", "Sample")
        self.assertEqual(fabric.request.call_count, 3)

    def test_paused_capacity_prevents_workspace_creation(self):
        fabric = Mock()
        fabric.request.return_value = response(body={"state": "Inactive", "displayName": "Paused capacity"})
        args = SimpleNamespace(capacity_id="capacity", workspace="New", workspace_id=None)
        with self.assertRaisesRegex(deploy.DeployError, "Resume it explicitly"):
            deploy.resolve_workspace(fabric, args)
        fabric.request.assert_called_once_with("GET", f"{deploy.FABRIC_API}/capacities/capacity")
        fabric.get_all.assert_not_called()

    def test_wrong_capacity_and_active_runner_block_changes(self):
        fabric = Mock()
        fabric.request.side_effect = [
            response(body={"state": "Active"}),
            response(body={"id": "workspace", "displayName": "Existing", "capacityId": "other"}),
        ]
        args = SimpleNamespace(capacity_id="capacity", workspace_id="workspace")
        with self.assertRaisesRegex(deploy.DeployError, "different capacity"):
            deploy.resolve_workspace(fabric, args)
        self.assertTrue(all(call.args[0] == "GET" for call in fabric.request.call_args_list))
        with patch.object(deploy, "find_item", return_value={"id": "notebook"}):
            fabric.get_all.return_value = [{"status": "InProgress"}]
            with self.assertRaisesRegex(deploy.DeployError, "does not interrupt work"):
                deploy.require_idle_notebooks(fabric, "workspace")

    def test_missing_database_does_not_finish_deployment(self):
        fabric = Mock()
        fabric.get_all.return_value = []
        with self.assertRaisesRegex(deploy.DeployError, "deployment is incomplete"):
            deploy.find_app_database(fabric, "workspace", "Bench")

    def test_schedule_readback_detects_missing_or_disabled_schedule(self):
        for actual in ([], [{"enabled": False, "configuration": {"type": "Cron", "interval": 5}}]):
            fabric = Mock()
            fabric.get_all.side_effect = [[], actual]
            with self.assertRaisesRegex(deploy.DeployError, "read-back"):
                deploy.set_poller_schedules(fabric, "workspace", "poller", [{"type": "Cron", "interval": 5}])
        fabric = Mock()
        config = {"type": "Cron", "interval": 5}
        fabric.get_all.side_effect = [[], [{"enabled": True, "configuration": config}]]
        deploy.set_poller_schedules(fabric, "workspace", "poller", [config])

    def test_all_workspaces_default_is_in_deployed_notebook(self):
        args = deploy.parse_args(["--workspace", "Portable", "--time-zone", "UTC"])
        catalog = deploy.cfg.catalog_workspace_ids(args.catalog, "any-workspace")
        sources = deploy.notebook_sources("Portable", catalog, ("server", "database"))
        self.assertIn("CATALOG_WORKSPACE_IDS = []", sources[deploy.RUNNER])
        for source in sources.values():
            self.assertIn('APP_NAME = "Portable"', source)
            self.assertIn('APP_SQL_DATABASE = "database"', source)
            compile(source, "deployed-notebook", "exec")

    def test_start_submission_is_not_reported_as_ready(self):
        fabric = Mock()
        fabric.get_all.return_value = []
        fabric.request.side_effect = [
            response(202, headers={"Location": "https://example.test/job"}),
            response(body={"status": "NotStarted"}),
        ]
        self.assertIn("check the app heartbeat", deploy.start_runner(fabric, "workspace", "runner"))
        fabric.request.side_effect = [
            response(202, headers={"Location": "https://example.test/job"}),
            response(body={"status": "Failed", "failureReason": "SQL login failed"}),
        ]
        with self.assertRaisesRegex(deploy.DeployError, "SQL login failed"):
            deploy.start_runner(fabric, "workspace", "runner")


if __name__ == "__main__":
    unittest.main()
