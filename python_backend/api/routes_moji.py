"""Local-only, same-origin font export for the bundled Studio."""
import json
from typing import Literal

from fastapi import APIRouter, HTTPException, Request, Response
from starlette.concurrency import run_in_threadpool
from starlette.datastructures import UploadFile

router = APIRouter()


@router.post("/moji/font/{fmt}")
async def export_font(request: Request, fmt: Literal["ttf", "otf"]):
    if (not request.client or request.client.host not in {"127.0.0.1", "::1"}
            or request.url.hostname not in {"localhost", "127.0.0.1", "::1"}
            or request.headers.get("origin") != str(request.base_url).rstrip("/")):
        raise HTTPException(403, "同じ端末の Moji Studio から出力してください。")
    size = request.headers.get("content-length", "")
    if not size.isdecimal() or len(size) > 9 or int(size) > 64 * 1024**2:
        raise HTTPException(413, "合計 64 MiB 以内にしてください。")
    try:
        from python_backend.services.moji_font import build_font
        import python_multipart  # noqa: F401
    except ImportError:
        raise HTTPException(503, "fonttools と python-multipart をインストールしてください。")
    try:
        async with request.form(max_files=16, max_fields=2, max_part_size=2**21) as form:
            mapping = json.loads(form["mapping"])
            if not isinstance(mapping, dict) or not 1 <= len(mapping) <= 1024:
                raise ValueError("1〜1024文字に対応しています。")
            names = list(dict.fromkeys(v for v in mapping.values() if isinstance(v, str)))
            files = form.getlist("source")
            if len(names) != len(files) or not all(isinstance(f, UploadFile) for f in files):
                raise ValueError("必要な書体を指定してください。")
            sources = {}
            for key, file in zip(names, files):
                raw = await file.read()
                if raw[:4] not in (b"OTTO", b"\x00\x01\x00\x00"):
                    raise ValueError("単体の TTF または OTF を指定してください。")
                sources[key] = raw
            result = await run_in_threadpool(build_font, mapping, sources, fmt, form.get("family", "Moji Mix"))
    except HTTPException:
        raise
    except ValueError as exc:
        raise HTTPException(422, str(exc)[:180])
    except Exception:
        raise HTTPException(422, "書体または字形を読み取れません。")
    return Response(result, media_type=f"font/{fmt}", headers={
        "Cache-Control": "no-store",
        "Content-Disposition": f'attachment; filename="MojiMix.{fmt}"',
    })
