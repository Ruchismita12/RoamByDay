from pathlib import Path
import traceback

import uvicorn
from fastapi import FastAPI, Request
from fastapi.responses import FileResponse, HTMLResponse, JSONResponse
from fastapi.staticfiles import StaticFiles
from fastapi.templating import Jinja2Templates
from pydantic import BaseModel, Field

from backend import resume_travel_agent, revise_travel_day, run_travel_agent

# This is kept from the original project to allow the existing synchronous
# agent functions to call async MCP helpers inside FastAPI.
import nest_asyncio

nest_asyncio.apply()

BASE_DIR = Path(__file__).resolve().parent

app = FastAPI(
    title="RoamByDay",
    description=(
        "LangGraph Multi-Agent Travel Planner with Supervisor, Guardrails, "
        "Human-in-the-Loop, and FastAPI Frontend"
    ),
    version="2.0.0",
)

app.mount(
    "/static",
    StaticFiles(directory=str(BASE_DIR / "static")),
    name="static",
)

templates = Jinja2Templates(directory=str(BASE_DIR / "templates"))


def static_asset(filename: str) -> str:
    version = (BASE_DIR / "static" / filename).stat().st_mtime_ns
    return f"/static/{filename}?v={version}"


templates.env.globals["static_asset"] = static_asset


class TravelRequest(BaseModel):
    message: str
    thread_id: str | None = None


class ApprovalRequest(BaseModel):
    thread_id: str = Field(min_length=1)
    approved: bool
    feedback: str = ""


class DayRevisionRequest(BaseModel):
    day: int = Field(ge=1, le=365)
    stops: list[str] = Field(max_length=30)
    context: str = Field(max_length=2000)
    instructions: str = Field(min_length=1, max_length=500)


@app.get("/", response_class=HTMLResponse)
async def home(request: Request):
    return templates.TemplateResponse(
        request=request,
        name="index.html",
        context={},
        headers={"Cache-Control": "no-cache"},
    )


@app.get("/trip-offline.js", include_in_schema=False)
async def trip_offline_worker():
    return FileResponse(
        BASE_DIR / "static" / "trip-offline.js",
        media_type="text/javascript",
        headers={"Cache-Control": "no-cache"},
    )


@app.get("/trips/shared", response_class=HTMLResponse)
async def shared_trip(request: Request):
    return templates.TemplateResponse(request=request, name="shared_trip.html")


@app.get("/trips/{trip_id}/edit", response_class=HTMLResponse)
async def edit_saved_trip(request: Request, trip_id: str):
    return templates.TemplateResponse(
        request=request,
        name="trip_editor.html",
        context={"saved_trip_id": trip_id},
        headers={"Cache-Control": "no-cache"},
    )


@app.post("/api/travel")
async def travel_planner(request_data: TravelRequest):
    try:
        user_message = request_data.message.strip()

        if not user_message:
            return JSONResponse(
                status_code=400,
                content={
                    "success": False,
                    "error": "Message cannot be empty.",
                },
            )

        result = run_travel_agent(
            user_input=user_message,
            thread_id=request_data.thread_id,
        )

        return JSONResponse(
            content={
                "success": True,
                **result,
            }
        )

    except Exception as exc:
        print("ERROR:", exc)
        traceback.print_exc()

        return JSONResponse(
            status_code=500,
            content={
                "success": False,
                "error": str(exc),
            },
        )


@app.post("/api/travel/approve")
async def approve_travel_plan(request_data: ApprovalRequest):
    try:
        if not request_data.approved and not request_data.feedback.strip():
            return JSONResponse(
                status_code=400,
                content={
                    "success": False,
                    "error": "Please provide revision feedback when rejecting the draft.",
                },
            )

        result = resume_travel_agent(
            thread_id=request_data.thread_id,
            approved=request_data.approved,
            feedback=request_data.feedback,
        )

        return JSONResponse(
            content={
                "success": True,
                **result,
            }
        )

    except Exception as exc:
        print("APPROVAL ERROR:", exc)
        traceback.print_exc()

        return JSONResponse(
            status_code=500,
            content={
                "success": False,
                "error": str(exc),
            },
        )


@app.post("/api/travel/revise-day")
def revise_day(request_data: DayRevisionRequest):
    instructions = request_data.instructions.strip()
    if not instructions:
        return JSONResponse(status_code=400, content={"error": "Enter a change for this day."})

    try:
        stops = revise_travel_day(
            request_data.day, request_data.stops, request_data.context, instructions
        )
    except Exception:
        traceback.print_exc()
        return JSONResponse(
            status_code=502, content={"error": "The AI provider could not revise this day."}
        )

    if not stops:
        return JSONResponse(
            status_code=502, content={"error": "No revised stops were returned. Try again."}
        )
    return {"stops": stops}


@app.get("/health")
async def health_check():
    return {
        "status": "ok",
        "message": "RoamByDay API is running",
        "features": [
            "supervisor_agent",
            "input_guardrail",
            "human_in_the_loop",
        ],
    }


@app.get("/favicon.ico")
async def favicon():
    return JSONResponse(content={})


if __name__ == "__main__":
    uvicorn.run(
        "app:app",
        host="127.0.0.1",
        port=8000,
        reload=True,
    )
