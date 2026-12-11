"""Read-only dashboard views for Alarms & Warnings."""

import asyncio

import aiohttp

from homeassistant.auth.permissions.const import POLICY_READ
from homeassistant.components import websocket_api
from homeassistant.const import EVENT_HOMEASSISTANT_STOP


def card_view(result, user):
    """Expose the status of detectors readable by this user."""
    if result["widgetsAdminOnly"] and not user.is_admin:
        return {"accessDenied": True, "zones": []}

    zones = []
    for zone in result["zones"]:
        detectors = [
            {key: detector[key] for key in ("entity", "kind", "available", "active", "triggered")}
            for detector in zone["detectors"]
            if user.permissions.check_entity(detector["entity"], POLICY_READ)
        ]
        if detectors or user.is_admin:
            zones.append({"id": zone["id"], "name": zone["name"], "armed": zone["armed"], "detectors": detectors})
    return {"connected": result["connected"], "zones": zones}


async def async_setup(hass, config):
    """Register a read-only command using the authenticated user."""
    connector = aiohttp.UnixConnector(path=hass.config.path(".alarms_warnings", "cards.sock"))
    session = aiohttp.ClientSession(connector=connector, timeout=aiohttp.ClientTimeout(total=7))

    @websocket_api.websocket_command({"type": "alarms_warnings/status"})
    @websocket_api.async_response
    async def status(_hass, connection, msg):
        try:
            async with session.get("http://localhost/view") as response:
                response.raise_for_status()
                result = await response.json()
            connection.send_result(msg["id"], card_view(result, connection.user))
        except (aiohttp.ClientError, OSError, asyncio.TimeoutError, ValueError, KeyError, TypeError):
            connection.send_error(msg["id"], "alarms_warnings_unavailable", "Alarms & Warnings is unavailable.")

    async def close(_event):
        await session.close()

    hass.bus.async_listen_once(EVENT_HOMEASSISTANT_STOP, close)
    websocket_api.async_register_command(hass, status)
    return True
