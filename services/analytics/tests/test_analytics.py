import os

os.environ["ANALYTICS_API_KEY"] = "test-analytics-key"

from fastapi.testclient import TestClient
from app.main import app

client = TestClient(app)
HEADERS = {"X-Service-Key": "test-analytics-key"}


def test_health():
    response = client.get("/health")
    assert response.status_code == 200
    assert response.json()["status"] == "ok"


def test_readiness():
    response = client.get("/ready")
    assert response.status_code == 200


def test_authentication_required():
    response = client.post(
        "/v1/analytics/summary",
        json={"tasks": [{"status": "DONE"}]},
    )
    assert response.status_code == 401


def test_task_analytics():
    response = client.post(
        "/v1/analytics/summary",
        headers=HEADERS,
        json={
            "tasks": [
                {"status": "DONE", "priority": "HIGH", "project_id": "p1", "assignee_id": "u1"},
                {"status": "TODO", "priority": "LOW", "project_id": "p1"},
                {"status": "IN_PROGRESS", "priority": "MEDIUM", "project_id": "p2", "assignee_id": "u2"}
            ]
        },
    )

    assert response.status_code == 200
    data = response.json()
    assert data["total_tasks"] == 3
    assert data["completion_rate_percent"] == 33.33
    assert data["assigned_tasks"] == 2
    assert data["unassigned_tasks"] == 1
    assert data["unique_projects"] == 2


def test_empty_tasks():
    response = client.post(
        "/v1/analytics/summary",
        headers=HEADERS,
        json={"tasks": []},
    )

    assert response.status_code == 200
    assert response.json()["total_tasks"] == 0


def test_csv_analytics():
    csv_data = (
        "status,priority,project_id,assignee_id\n"
        "DONE,HIGH,p1,u1\n"
        "TODO,LOW,p1,\n"
    )

    response = client.post(
        "/v1/analytics/csv/summary",
        headers=HEADERS,
        content=csv_data.encode("utf-8"),
    )

    assert response.status_code == 200
    assert response.json()["total_tasks"] == 2
    assert response.json()["completion_rate_percent"] == 50


def test_csv_requires_status_column():
    response = client.post(
        "/v1/analytics/csv/summary",
        headers=HEADERS,
        content=b"priority,project_id\nHIGH,p1\n",
    )

    assert response.status_code == 422


def test_invalid_csv_row():
    response = client.post(
        "/v1/analytics/csv/summary",
        headers=HEADERS,
        content=b"status,priority\n,HIGH\n",
    )

    assert response.status_code == 422


def test_csv_size_limit():
    response = client.post(
        "/v1/analytics/csv/summary",
        headers=HEADERS,
        content=b"x" * (2 * 1024 * 1024 + 1),
    )

    assert response.status_code == 413
