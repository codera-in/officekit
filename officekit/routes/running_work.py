"""How far a request the app is waiting on has got, and the Cancel for it (see ``engine_work``)."""

from typing import Annotated, Literal

from fastapi import APIRouter, HTTPException, Path
from pydantic import BaseModel

from officekit.engines import engine_work

router = APIRouter()
CANCEL_BODY_LIMIT = 1024
BODY_LIMITS = {"/api/running-work/*/cancellations": CANCEL_BODY_LIMIT}
EXPOSE_HEADERS = ()
WorkId = Annotated[str, Path(min_length=36, max_length=36)]


class RunningWork(BaseModel):
    id: str
    state: Literal["running", "stopping"]
    step: str
    done: int | None
    total: int | None
    unit: Literal["page", "sheet", "file", "image", "percent"] | None


def _answer(read, work_id):
    try:
        return read(work_id)
    except KeyError:
        raise HTTPException(status_code=404, detail="This work is not running.") from None


@router.get("/api/running-work/{work_id}", response_model=RunningWork)
async def running_work(work_id: WorkId):
    return _answer(engine_work.status, work_id)


@router.post("/api/running-work/{work_id}/cancellations", response_model=RunningWork, status_code=202)
async def cancel_running_work(work_id: WorkId):
    return _answer(engine_work.cancel, work_id)
