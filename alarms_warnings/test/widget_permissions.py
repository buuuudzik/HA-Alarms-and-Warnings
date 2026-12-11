"""Run without a live Home Assistant instance: python3 test/widget_permissions.py."""

import importlib.util
import sys
import types
import unittest
from pathlib import Path

for module in ("aiohttp", "homeassistant.auth.permissions.const", "homeassistant.components", "homeassistant.const"):
    sys.modules[module] = types.ModuleType(module)
sys.modules["homeassistant.auth.permissions.const"].POLICY_READ = "read"
sys.modules["homeassistant.components"].websocket_api = object()
sys.modules["homeassistant.const"].EVENT_HOMEASSISTANT_STOP = "stop"

spec = importlib.util.spec_from_file_location("alarms_warnings", Path(__file__).parents[1] / "custom_components/alarms_warnings/__init__.py")
integration = importlib.util.module_from_spec(spec)
spec.loader.exec_module(integration)


class WidgetPermissions(unittest.TestCase):
    def test_denies_non_admin_when_option_is_enabled(self):
        result = {"widgetsAdminOnly": True, "zones": []}
        user = types.SimpleNamespace(is_admin=False)
        self.assertEqual(integration.card_view(result, user), {"accessDenied": True, "zones": []})

    def test_standard_user_only_sees_permitted_detectors(self):
        result = {
            "widgetsAdminOnly": False,
            "connected": True,
            "zones": [
                {"id": "entry", "name": "Entry", "armed": True, "detectors": [
                    {"entity": "binary_sensor.door", "kind": "contact", "available": True, "active": False, "triggered": False, "private": "hidden"},
                    {"entity": "binary_sensor.private", "kind": "motion", "available": True, "active": True, "triggered": True},
                ]},
                {"id": "office", "name": "Office", "armed": True, "detectors": [
                    {"entity": "binary_sensor.hidden", "kind": "motion", "available": True, "active": False, "triggered": False},
                ]},
            ],
        }
        def user(admin):
            return types.SimpleNamespace(is_admin=admin, permissions=types.SimpleNamespace(
                check_entity=lambda entity, policy: (admin or entity == "binary_sensor.door") and policy == "read"))

        view = integration.card_view(result, user(False))
        self.assertEqual([zone["id"] for zone in view["zones"]], ["entry"])
        self.assertEqual([detector["entity"] for detector in view["zones"][0]["detectors"]], ["binary_sensor.door"])
        self.assertNotIn("private", view["zones"][0]["detectors"][0])
        self.assertEqual(len(integration.card_view(result, user(True))["zones"]), 2)


if __name__ == "__main__":
    unittest.main()
