import hmac
import os

from fastapi import Depends, FastAPI, Header, HTTPException, Request
from pydantic import BaseModel, Field

from app.processor import MAX_ROWS, TaskRecord, AnalyticsSummary, summarize_tasks

app = FastAPI(
    title="WorkSphere Analytics",
    version="1.0.0",
    description="Task analytics and processing service",
)

API_KEY = os.getenv("ANALYTICS_API_KEY")
MAX_CSV_BYTES = 2 * 1024 * 1024


class TasksPayload(BaseModel):
    tasks: list[TaskRecord] = Field(max_length=MAX_ROWS)


def verify_api_key(x_service_key: str | None = Header(default=None)):
    if not API_KEY:
        raise HTTPException(status_code=503, detail="Analytics service key is not configured")
    if not x_service_key or not hmac.compare_digest(x_service_key, API_KEY):
        raise HTTPException(status_code=401, detail="Invalid or missing service API key")


@app.get("/health")
def health():
    return {"status": "ok", "service": "worksphere-analytics"}


@app.get("/ready")
def ready():
    return {"status": "ready", "processor": "available"}


@app.post(
    "/v1/analytics/summary",
    response_model=AnalyticsSummary,
    dependencies=[Depends(verify_api_key)],
)
def analytics_summary(payload: TasksPayload):
    return summarize_tasks(payload.tasks)


@app.post(
    "/v1/analytics/csv/summary",
    response_model=AnalyticsSummary,
    dependencies=[Depends(verify_api_key)],
)
async def csv_summary(request: Request):
    body = await request.body()

    if len(body) > MAX_CSV_BYTES:
        raise HTTPException(status_code=413, detail="CSV exceeds 2 MB limit")

    try:
        import csv
        import io

        reader = csv.DictReader(io.StringIO(body.decode("utf-8-sig")))

        if not reader.fieldnames or "status" not in reader.fieldnames:
            raise ValueError("CSV must contain a status column")

        tasks = []
        for row_number, row in enumerate(reader, start=2):
            if len(tasks) >= MAX_ROWS:
                raise ValueError("CSV exceeds 10000 rows")
            try:
                tasks.append(TaskRecord.model_validate(row))
            except Exception as exc:
                raise ValueError(f"Invalid CSV row {row_number}") from exc

    except UnicodeDecodeError:
        raise HTTPException(status_code=400, detail="CSV must be UTF-8 encoded")
    except ValueError as exc:
        raise HTTPException(status_code=422, detail=str(exc))

    return summarize_tasks(tasks)

