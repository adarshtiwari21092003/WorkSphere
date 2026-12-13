from collections import Counter
from pydantic import BaseModel, ConfigDict, Field

MAX_ROWS = 10000

class TaskRecord(BaseModel):
    model_config = ConfigDict(str_strip_whitespace=True)
    status: str = Field(min_length=1, max_length=50)
    priority: str = Field(default="UNKNOWN", max_length=50)
    project_id: str | None = Field(default=None, max_length=100)
    assignee_id: str | None = Field(default=None, max_length=100)

class AnalyticsSummary(BaseModel):
    total_tasks: int
    by_status: dict[str, int]
    by_priority: dict[str, int]
    completion_rate_percent: float
    assigned_tasks: int
    unassigned_tasks: int
    unique_projects: int

def summarize_tasks(tasks):
    statuses = Counter()
    priorities = Counter()
    projects = set()
    assigned = 0
    completed = 0
    total = 0

    for task in tasks:
        total += 1
        status = task.status.strip().upper()
        priority = (task.priority or "UNKNOWN").strip().upper() or "UNKNOWN"
        statuses[status] += 1
        priorities[priority] += 1
        if task.project_id:
            projects.add(task.project_id)
        if task.assignee_id:
            assigned += 1
        if status in {"DONE", "COMPLETED", "CLOSED"}:
            completed += 1

    return AnalyticsSummary(
        total_tasks=total,
        by_status=dict(sorted(statuses.items())),
        by_priority=dict(sorted(priorities.items())),
        completion_rate_percent=round(completed * 100 / total, 2) if total else 0,
        assigned_tasks=assigned,
        unassigned_tasks=total - assigned,
        unique_projects=len(projects),
    )
