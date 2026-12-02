from __future__ import annotations

import csv
import html
import io
import json
import os
from urllib.parse import quote
from collections.abc import AsyncGenerator
from contextlib import asynccontextmanager
from datetime import datetime, timezone
from typing import Annotated, Literal

from bson import ObjectId
from bson.errors import InvalidId
from dotenv import load_dotenv
from fastapi import FastAPI, File, Form, HTTPException, Request, UploadFile, status
from fastapi.middleware.cors import CORSMiddleware
from fastapi.responses import HTMLResponse, Response
from gridfs import AsyncGridFSBucket
from gridfs.errors import NoFile
from pydantic import BaseModel, Field, field_validator
from pymongo import ASCENDING, AsyncMongoClient
from pymongo.errors import PyMongoError

load_dotenv()

COLLECTION_FIELDS = {
    "vlogs": ("caption", "duration_seconds", "video_url"),
    "sentiments": ("mood", "intensity", "note"),
    "gps": ("latitude", "longitude", "accuracy_meters", "captured_at"),
}
MAX_VLOG_BYTES = 8 * 1024 * 1024


class SentimentCreate(BaseModel):
    mood: Literal["happy", "calm", "sad", "anxious", "angry", "neutral"]
    intensity: Annotated[int, Field(ge=1, le=5)] = 3
    note: Annotated[str, Field(max_length=500)] = ""

    @field_validator("note")
    @classmethod
    def strip_note(cls, value: str) -> str:
        return value.strip()


class GPSCreate(BaseModel):
    latitude: Annotated[float, Field(ge=-90, le=90, allow_inf_nan=False)]
    longitude: Annotated[float, Field(ge=-180, le=180, allow_inf_nan=False)]
    accuracy_meters: Annotated[
        float, Field(ge=0, le=100000, allow_inf_nan=False)
    ] = 0
    captured_at: datetime = Field(default_factory=lambda: datetime.now(timezone.utc))


class VlogMetadata(BaseModel):
    id: str
    caption: str
    duration_seconds: int
    video_url: str
    created_at: datetime


class RecordCreated(BaseModel):
    id: str
    created_at: datetime


@asynccontextmanager
async def lifespan(app: FastAPI) -> AsyncGenerator[None, None]:
    uri = os.getenv("MONGODB_URI")
    if not uri:
        raise RuntimeError("MONGODB_URI is missing; configure it in backend/.env.")

    client = AsyncMongoClient(uri, serverSelectionTimeoutMS=10000)
    try:
        await client.admin.command("ping")
        app.state.mongo_client = client
        app.state.db = client[os.getenv("MONGODB_DATABASE", "emogo")]
        app.state.vlog_bucket = AsyncGridFSBucket(app.state.db, bucket_name="vlogs")
        for collection_name in COLLECTION_FIELDS:
            await app.state.db[collection_name].create_index(
                [("created_at", ASCENDING)]
            )
        yield
    finally:
        await client.close()


app = FastAPI(
    title="EmoGo API",
    description="Collects vlog, sentiment, and GPS records for the EmoGo app.",
    lifespan=lifespan,
)

app.add_middleware(
    CORSMiddleware,
    allow_origins=["*"],
    allow_methods=["GET", "POST"],
    allow_headers=["*"],
)


async def insert_record(
    request: Request,
    collection_name: str,
    values: dict[str, object],
) -> RecordCreated:
    created_at = datetime.now(timezone.utc)
    result = await request.app.state.db[collection_name].insert_one(
        {**values, "created_at": created_at}
    )
    return RecordCreated(id=str(result.inserted_id), created_at=created_at)


@app.get("/health")
async def health(request: Request) -> dict[str, str]:
    await request.app.state.db.command("ping")
    return {"status": "ok"}


@app.post(
    "/api/vlogs",
    response_model=VlogMetadata,
    status_code=status.HTTP_201_CREATED,
)
async def create_vlog(
    request: Request,
    video: Annotated[UploadFile, File()],
    duration_seconds: Annotated[int, Form()],
    caption: Annotated[str, Form(max_length=500)] = "",
) -> VlogMetadata:
    if duration_seconds != 1:
        raise HTTPException(status_code=422, detail="Vlog videos must be 1 second.")
    if not video.content_type or not video.content_type.startswith("video/"):
        raise HTTPException(status_code=415, detail="A video file is required.")

    content = await video.read(MAX_VLOG_BYTES + 1)
    if not content:
        raise HTTPException(status_code=422, detail="The video file is empty.")
    if len(content) > MAX_VLOG_BYTES:
        raise HTTPException(status_code=413, detail="Video must be 8 MB or smaller.")

    created_at = datetime.now(timezone.utc)
    filename = video.filename or "vlog.mp4"
    upload = request.app.state.vlog_bucket.open_upload_stream(
        filename,
        metadata={"contentType": video.content_type, "durationSeconds": 1},
    )
    await upload.write(content)
    await upload.close()

    video_id = str(upload._id)
    record = {
        "caption": caption.strip(),
        "duration_seconds": 1,
        "video_id": video_id,
        "content_type": video.content_type,
        "size_bytes": len(content),
        "created_at": created_at,
    }
    try:
        await request.app.state.db["vlogs"].insert_one(record)
    except PyMongoError:
        await request.app.state.vlog_bucket.delete(ObjectId(video_id))
        raise

    return VlogMetadata(
        id=video_id,
        caption=record["caption"],
        duration_seconds=1,
        video_url=f"/media/{quote(video_id)}",
        created_at=created_at,
    )


@app.post(
    "/api/sentiments",
    response_model=RecordCreated,
    status_code=status.HTTP_201_CREATED,
)
async def create_sentiment(
    payload: SentimentCreate,
    request: Request,
) -> RecordCreated:
    return await insert_record(
        request,
        "sentiments",
        {
            "mood": payload.mood,
            "intensity": payload.intensity,
            "note": payload.note,
        },
    )


@app.post(
    "/api/gps",
    response_model=RecordCreated,
    status_code=status.HTTP_201_CREATED,
)
async def create_gps(payload: GPSCreate, request: Request) -> RecordCreated:
    return await insert_record(
        request,
        "gps",
        {
            "latitude": payload.latitude,
            "longitude": payload.longitude,
            "accuracy_meters": payload.accuracy_meters,
            "captured_at": payload.captured_at,
        },
    )


def get_collection_name(kind: str) -> str:
    if kind not in COLLECTION_FIELDS:
        raise HTTPException(status_code=404, detail="Unknown data type.")
    return kind


def export_value(record: dict[str, object], key: str) -> str:
    value = record.get(key, "")
    if key == "_id":
        return str(value)
    if key == "video_url":
        video_id = record.get("video_id")
        return f"/media/{quote(str(video_id))}" if video_id else ""
    if isinstance(value, datetime):
        if value.tzinfo is None:
            value = value.replace(tzinfo=timezone.utc)
        return value.isoformat()
    if isinstance(value, (dict, list)):
        return json.dumps(value, ensure_ascii=False)
    return str(value)


async def get_records(request: Request, collection_name: str) -> list[dict[str, object]]:
    cursor = request.app.state.db[collection_name].find({}).sort(
        "created_at", ASCENDING
    )
    return await cursor.to_list(length=None)


@app.get("/export", response_class=HTMLResponse)
async def export_page(request: Request) -> HTMLResponse:
    sections: list[str] = []
    for collection_name, fields in COLLECTION_FIELDS.items():
        records = await get_records(request, collection_name)
        columns = ("_id", "created_at", *fields)
        headings = "".join(f"<th>{html.escape(column)}</th>" for column in columns)
        rows = []
        for record in records:
            cells = []
            for column in columns:
                value = export_value(record, column)
                if column == "video_url" and value:
                    safe_url = html.escape(value, quote=True)
                    cell = (
                        f'<video controls preload="metadata" width="240" '
                        f'src="{safe_url}"></video><br>'
                        f'<a href="{safe_url}?download=1">下載影片</a>'
                    )
                else:
                    cell = html.escape(value)
                cells.append(f"<td>{cell}</td>")
            rows.append(f"<tr>{''.join(cells)}</tr>")
        table_body = "".join(rows) or (
            f'<tr><td colspan="{len(columns)}">尚無資料</td></tr>'
        )
        sections.append(
            f"""
            <section>
              <h2>{html.escape(collection_name)} ({len(records)} 筆)</h2>
              <p><a href="/export/{collection_name}.csv">下載 CSV</a>
                 · <a href="/export/{collection_name}.json">下載 JSON</a></p>
              <div class="table-wrap"><table>
                <thead><tr>{headings}</tr></thead><tbody>{table_body}</tbody>
              </table></div>
            </section>
            """
        )

    body = "".join(sections)
    return HTMLResponse(
        f"""<!doctype html>
        <html lang="zh-Hant"><head><meta charset="utf-8">
        <meta name="viewport" content="width=device-width, initial-scale=1">
        <title>EmoGo 資料匯出</title>
        <style>
          body {{ font: 16px system-ui, sans-serif; margin: 24px auto; max-width: 1100px;
                 padding: 0 16px; color: #252943; }}
          h1 {{ color: #5265bb; }} section {{ margin: 28px 0; }}
          .table-wrap {{ overflow-x: auto; }} table {{ border-collapse: collapse; width: 100%; }}
          th, td {{ border: 1px solid #dfe2ee; padding: 8px; text-align: left; }}
          th {{ background: #f2f4fb; }} a {{ color: #4057b2; }}
        </style></head><body>
        <h1>EmoGo 資料匯出</h1>
        <p>此頁面列出所有已收集紀錄。時間以 UTC 儲存並顯示。</p>
        {body}
        </body></html>"""
    )


@app.get("/media/{video_id}")
async def get_vlog_video(
    video_id: str,
    request: Request,
    download: bool = False,
) -> Response:
    try:
        object_id = ObjectId(video_id)
        grid_file = await request.app.state.vlog_bucket.open_download_stream(object_id)
    except (InvalidId, NoFile):
        raise HTTPException(status_code=404, detail="Vlog video not found.")

    content = await grid_file.read()
    media_type = (
        grid_file.metadata.get("contentType", "application/octet-stream")
        if grid_file.metadata
        else "application/octet-stream"
    )
    disposition = "attachment" if download else "inline"
    safe_name = quote(os.path.basename(grid_file.filename))
    return Response(
        content=content,
        media_type=media_type,
        headers={"Content-Disposition": f"{disposition}; filename*=UTF-8''{safe_name}"},
    )


@app.get("/export/{kind}.csv")
async def export_csv(kind: str, request: Request) -> Response:
    collection_name = get_collection_name(kind)
    columns = ("_id", "created_at", *COLLECTION_FIELDS[collection_name])
    output = io.StringIO(newline="")
    writer = csv.DictWriter(output, fieldnames=columns)
    writer.writeheader()
    for record in await get_records(request, collection_name):
        writer.writerow({column: export_value(record, column) for column in columns})

    return Response(
        content="\ufeff" + output.getvalue(),
        media_type="text/csv; charset=utf-8",
        headers={"Content-Disposition": f'attachment; filename="{kind}.csv"'},
    )


@app.get("/export/{kind}.json")
async def export_json(kind: str, request: Request) -> Response:
    collection_name = get_collection_name(kind)
    columns = ("_id", "created_at", *COLLECTION_FIELDS[collection_name])
    records = await get_records(request, collection_name)
    payload = [
        {column: export_value(record, column) for column in columns}
        for record in records
    ]

    return Response(
        content=json.dumps(payload, ensure_ascii=False, indent=2),
        media_type="application/json",
        headers={"Content-Disposition": f'attachment; filename="{kind}.json"'},
    )
