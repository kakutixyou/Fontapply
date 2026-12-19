
# python_backend/api/routes_collab.py
from __future__ import annotations

import json
import logging
import uuid

from datetime import datetime, timezone
from typing import Any, Dict

from fastapi import APIRouter, WebSocket, WebSocketDisconnect

from ..services.collab_engine.connection_manager import (
    connection_manager,
)

from ..services.collab_engine.operation_transform import (
    Operation,
    OperationType,
    OperationContext,
    transform_engine,
)

logger = logging.getLogger(__name__)

router = APIRouter(
    prefix="/collab",
    tags=["collaboration"],
)

# ============================================================
# WebSocket Connection Registry
# ============================================================

active_connections: Dict[str, WebSocket] = {}


# ============================================================
# Serialization
# ============================================================

def serialize_message(data: dict) -> str:
    return json.dumps(
        data,
        ensure_ascii=False,
        default=str,
    )


async def send_to_session(
    session_id: str,
    message: dict,
) -> bool:
    """特定セッションにメッセージを送信する。"""

    websocket = active_connections.get(session_id)

    if websocket is None:
        return False

    try:
        await websocket.send_text(serialize_message(message))
        return True

    except (RuntimeError, WebSocketDisconnect):
        logger.warning(
            "WebSocket send failed: session=%s",
            session_id,
        )
        return False

    except Exception:
        logger.exception(
            "Unexpected WebSocket send error: session=%s",
            session_id,
        )
        return False


def cleanup_session(session_id: str) -> None:
    """セッション関連情報を整理する。"""

    active_connections.pop(session_id, None)

    try:
        connection_manager.close_session(session_id)
    except Exception:
        logger.exception(
            "Failed to close session: %s",
            session_id,
        )


# ============================================================
# WebSocket Endpoint
# ============================================================

@router.websocket("/ws/{project_id}/{user_id}")
async def websocket_endpoint(
    websocket: WebSocket,
    project_id: str,
    user_id: str,
):
    session_id = None
    connected = False

    try:
        session = connection_manager.create_session(
            user_id,
            project_id,
        )

        session_id = session.session_id

        await websocket.accept()
        connected = True

        active_connections[session_id] = websocket

        # Operation Context
        if project_id not in transform_engine.contexts:
            transform_engine.contexts[project_id] = {}

        transform_engine.contexts[project_id][session_id] = (
            OperationContext(
                user_id=user_id,
                session_id=session_id,
            )
        )

        logger.info(
            "User joined: project=%s user=%s session=%s",
            project_id,
            user_id,
            session_id,
        )

        await broadcast_presence(
            project_id,
            {
                "type": "user_joined",
                "user_id": user_id,
                "session_id": session_id,
                "active_users": connection_manager.get_active_users(
                    project_id
                ),
            },
        )

        # Receive Loop
        while True:
            raw_data = await websocket.receive_text()

            try:
                message = json.loads(raw_data)

                if not isinstance(message, dict):
                    raise ValueError("Message must be a JSON object")

            except (json.JSONDecodeError, ValueError):
                await send_to_session(
                    session_id,
                    {
                        "type": "error",
                        "message": "Invalid JSON message",
                    },
                )
                continue

            try:
                await handle_message(
                    message,
                    session_id,
                    project_id,
                    user_id,
                )

            except (ValueError, TypeError, KeyError) as exc:
                logger.warning(
                    "Invalid collaboration message: %s",
                    exc,
                )

                await send_to_session(
                    session_id,
                    {
                        "type": "error",
                        "message": str(exc),
                    },
                )

            except Exception:
                logger.exception(
                    "Message handling failed: project=%s session=%s",
                    project_id,
                    session_id,
                )

                await send_to_session(
                    session_id,
                    {
                        "type": "error",
                        "message": "Internal collaboration error",
                    },
                )

    except WebSocketDisconnect:
        logger.info(
            "WebSocket disconnected: session=%s",
            session_id,
        )

    except Exception:
        logger.exception(
            "WebSocket endpoint error: session=%s",
            session_id,
        )

    finally:
        if session_id is not None:
            cleanup_session(session_id)

            # Operation Context Cleanup
            contexts = transform_engine.contexts.get(project_id)

            if contexts is not None:
                contexts.pop(session_id, None)

                if not contexts:
                    transform_engine.contexts.pop(
                        project_id,
                        None,
                    )

            if connected:
                try:
                    await broadcast_presence(
                        project_id,
                        {
                            "type": "user_left",
                            "user_id": user_id,
                            "session_id": session_id,
                            "active_users": (
                                connection_manager.get_active_users(
                                    project_id
                                )
                            ),
                        },
                    )
                except Exception:
                    logger.exception(
                        "Failed to broadcast user_left"
                    )


# ============================================================
# Message Router
# ============================================================

async def handle_message(
    message: dict,
    session_id: str,
    project_id: str,
    user_id: str,
):
    msg_type = message.get("type")

    if msg_type == "ping":
        await send_to_session(
            session_id,
            {
                "type": "pong",
                "timestamp": datetime.now(
                    timezone.utc
                ).timestamp(),
            },
        )

    elif msg_type == "operation":
        await handle_operation(
            message,
            session_id,
            project_id,
            user_id,
        )

    elif msg_type == "presence":
        await handle_presence(
            message,
            session_id,
            project_id,
            user_id,
        )

    elif msg_type == "sync_request":
        await handle_sync_request(
            message,
            session_id,
            project_id,
        )

    else:
        await send_to_session(
            session_id,
            {
                "type": "error",
                "message": f"Unknown message type: {msg_type}",
            },
        )


# ============================================================
# Presence Management
# ============================================================

async def handle_presence(
    message: dict,
    session_id: str,
    project_id: str,
    user_id: str,
):
    cursor = message.get("cursor") or {}

    cursor_x = cursor.get("x", 0)
    cursor_y = cursor.get("y", 0)

    if not isinstance(cursor_x, (int, float)):
        raise ValueError("Invalid cursor x coordinate")

    if not isinstance(cursor_y, (int, float)):
        raise ValueError("Invalid cursor y coordinate")

    cursor_x = int(cursor_x)
    cursor_y = int(cursor_y)

    glyph_id = message.get("selected_glyph")

    if glyph_id is not None and not isinstance(glyph_id, str):
        raise ValueError("Invalid selected_glyph")

    glyph_id = glyph_id or ""

    connection_manager.update_presence(
        session_id,
        cursor_x,
        cursor_y,
        glyph_id,
    )

    await broadcast_presence(
        project_id,
        {
            "type": "cursor_moved",
            "user_id": user_id,
            "session_id": session_id,
            "cursor": {
                "x": cursor_x,
                "y": cursor_y,
            },
            "selected_glyph": glyph_id,
        },
        exclude_session_id=session_id,
    )


# ============================================================
# Operation Processing
# ============================================================

async def handle_operation(
    message: dict,
    session_id: str,
    project_id: str,
    user_id: str,
):
    operation_type = message.get("operation_type")

    if not operation_type:
        raise ValueError("operation_type is required")

    try:
        op_type = OperationType(operation_type)
    except ValueError as exc:
        raise ValueError(
            f"Unsupported operation type: {operation_type}"
        ) from exc

    client_version = message.get("client_version", 0)

    if (
        not isinstance(client_version, int)
        or isinstance(client_version, bool)
        or client_version < 0
    ):
        raise ValueError("Invalid client_version")

    content = message.get("content", {})

    if not isinstance(content, dict):
        raise ValueError("Operation content must be an object")

    glyph_id = message.get("glyph_id")

    if glyph_id is None:
        raise ValueError("glyph_id is required")

    if not isinstance(glyph_id, str):
        raise ValueError("Invalid glyph_id")

    op = Operation(
        id=str(uuid.uuid4()),
        type=op_type,
        user_id=user_id,
        session_id=session_id,
        project_id=project_id,
        glyph_id=glyph_id,
        timestamp=datetime.now(
            timezone.utc
        ).timestamp(),
        content=content,
        client_version=client_version,
    )

    # Apply Operation
    success, error_message = transform_engine.apply_operation(op)

    if not success:
        await send_to_session(
            session_id,
            {
                "type": "error",
                "message": error_message,
            },
        )
        return

    # Broadcast to other users
    await broadcast_operation(
        project_id,
        session_id,
        op.to_dict(),
    )


# ============================================================
# Synchronization
# ============================================================

async def handle_sync_request(
    message: dict,
    session_id: str,
    project_id: str,
):
    client_version = message.get("client_version", 0)

    if (
        not isinstance(client_version, int)
        or isinstance(client_version, bool)
        or client_version < 0
    ):
        raise ValueError("Invalid client_version")

    operations = transform_engine.get_all_operations(
        project_id,
        client_version,
    )

    await send_to_session(
        session_id,
        {
            "type": "sync_response",
            "operations": [
                op.to_dict()
                for op in operations
            ],
            "server_version": client_version + len(operations),
        },
    )


# ============================================================
# Broadcast Operations
# ============================================================

async def broadcast_operation(
    project_id: str,
    sender_session_id: str,
    operation: dict,
):
    sessions = connection_manager.active_sessions.get(
        project_id,
        {},
    )

    # Snapshot prevents dictionary changes during iteration.
    for session_id, session in list(sessions.items()):

        if session_id == sender_session_id:
            continue

        success = await send_to_session(
            session_id,
            {
                "type": "remote_operation",
                "operation": operation,
                "sender_user_id": session.user_id,
            },
        )

        if not success:
            logger.warning(
                "Operation delivery failed: session=%s",
                session_id,
            )


# ============================================================
# Broadcast Presence
# ============================================================

async def broadcast_presence(
    project_id: str,
    message: dict,
    exclude_session_id: str | None = None,
):
    sessions = connection_manager.active_sessions.get(
        project_id,
        {},
    )

    for session_id in list(sessions.keys()):

        if session_id == exclude_session_id:
            continue

        success = await send_to_session(
            session_id,
            message,
        )

        if not success:
            logger.warning(
                "Presence delivery failed: session=%s",
                session_id,
            )
