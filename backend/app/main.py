import asyncio
import logging
from contextlib import asynccontextmanager
from fastapi import FastAPI, Request
from fastapi.responses import JSONResponse
from fastapi.middleware.cors import CORSMiddleware
from backend.app.core.config import settings
from backend.app.db.session import engine, Base
from backend.app.api.api import api_router
from backend.app.services.scheduler_service import scheduler_service
from backend.app.services.emotion_service import emotion_service
from backend.app.services.groq_client import GroqUnavailable, make_client
import backend.app.models # Register all models

def check_groq_key() -> None:
    """Logs at start-up whether the Groq key works, so a bad key is not mistaken for an app bug."""
    log = logging.getLogger("uvicorn.error")
    client = make_client()
    if client is None:
        log.error("GROQ_API_KEY is not set: replies will be canned and voice turns will fail.")
        return
    try:
        client.models.list()
        log.info("Groq API key accepted.")
    except Exception as e:
        log.error(f"Groq API key check failed: {e}")


@asynccontextmanager
async def lifespan(app: FastAPI):
    # Startup: Create tables if not exist
    try:
        async with engine.begin() as conn:
            await conn.run_sync(Base.metadata.create_all)
    except Exception as e:
        import logging
        logging.getLogger("uvicorn.error").error(f"Database initialization notice: {e}")
    
    # The audio library compiles itself on first use, which takes several seconds.
    # Do that now, in the background, rather than during someone's first turn.
    warm_up = asyncio.create_task(asyncio.to_thread(emotion_service.warm_up))
    key_check = asyncio.create_task(asyncio.to_thread(check_groq_key))

    # Start APScheduler background worker
    scheduler_service.start()
    
    yield
    
    # Shutdown
    warm_up.cancel()
    key_check.cancel()
    scheduler_service.shutdown()

app = FastAPI(
    title=settings.PROJECT_NAME,
    openapi_url=f"{settings.API_V1_STR}/openapi.json",
    lifespan=lifespan,
    description="Serenity 2.0 Backend: Emotion-Aware AI Companion API"
)

# CORS middleware for frontend integration
raw_origins = getattr(settings, "CORS_ORIGINS", "*")
default_local = [
    "http://localhost:5173", 
    "http://localhost:3000", 
    "http://127.0.0.1:5173", 
    "http://127.0.0.1:3000"
]

if raw_origins and raw_origins != "*":
    # Production: Strictly allow only the configured domain(s) + localhost for local development
    allowed_origins = [o.strip().rstrip("/") for o in raw_origins.split(",") if o.strip()]
    for local_url in default_local:
        if local_url not in allowed_origins:
            allowed_origins.append(local_url)

    app.add_middleware(
        CORSMiddleware,
        allow_origins=allowed_origins,
        allow_credentials=True,
        allow_methods=["*"],
        allow_headers=["*"],
    )
else:
    # Development fallback when no specific domain is set in .env
    app.add_middleware(
        CORSMiddleware,
        allow_origins=["*"],
        allow_origin_regex=r"^https:\/\/serenity-frontend.*\.onrender\.com$|^http:\/\/(localhost|127\.0\.0\.1)(:\d+)?$",
        allow_credentials=True,
        allow_methods=["*"],
        allow_headers=["*"],
    )

@app.exception_handler(GroqUnavailable)
async def groq_unavailable(_: Request, error: GroqUnavailable):
    headers = {"Retry-After": str(int(error.retry_after) + 1)} if error.retry_after else None
    return JSONResponse(status_code=error.status_code, content={"detail": error.message}, headers=headers)


app.include_router(api_router, prefix=settings.API_V1_STR)

@app.get("/")
async def root():
    return {
        "status": "healthy",
        "app": "Serenity 2.0 Backend API",
        "version": "2.0.0",
        "docs_url": "/docs"
    }
