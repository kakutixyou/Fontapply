# python_backend/api/routes_memory.py
import os
import json
from fastapi import APIRouter, HTTPException
from pydantic import BaseModel
from typing import List, Dict, Any

router = APIRouter(prefix="/api/memory", tags=["Memory / Sheet Save"])

# 保存先ディレクトリ（自動的に作られます）
SAVE_DIR = os.path.join(os.path.dirname(__file__), "..", "saved_sheets")
os.makedirs(SAVE_DIR, exist_ok=True)


class SheetSavePayload(BaseModel):
    paperSize: str = "B4"
    showStudentInfo: bool = True
    elements: List[Dict[str, Any]]


@router.post("/sheet/{project_id}")
async def save_sheet_state(project_id: str, payload: SheetSavePayload):
    """解答用紙の途中経過を JSON ファイルとして保存する"""
    file_path = os.path.join(SAVE_DIR, f"sheet_{project_id}.json")
    try:
        with open(file_path, "w", encoding="utf-8") as f:
            json.dump(payload.model_dict() if hasattr(payload, "model_dict") else payload.dict(), f, ensure_ascii=False, indent=2)
        return {"status": "saved", "file": file_path}
    except Exception as e:
        raise HTTPException(status_code=500, detail=str(e))


@router.get("/sheet/{project_id}")
async def load_sheet_state(project_id: str):
    """保存された解答用紙の JSON データを読み込む"""
    file_path = os.path.join(SAVE_DIR, f"sheet_{project_id}.json")
    if not os.path.exists(file_path):
        return {"status": "empty", "data": None}
    try:
        with open(file_path, "r", encoding="utf-8") as f:
            data = json.load(f)
        return {"status": "loaded", "data": data}
    except Exception as e:
        raise HTTPException(status_code=500, detail=str(e))