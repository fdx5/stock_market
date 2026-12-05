"""Read-only: the shape statistics the SNS publisher samples from (services/social_learning)."""
from fastapi import APIRouter, Response

from app.services import social_learning

router = APIRouter()


@router.get("/model")
def learning_model(response: Response):
    response.headers["Cache-Control"] = "public, max-age=300"
    try:
        return social_learning.latest_model()
    except Exception:
        # The publisher treats an empty model as "try every shape first"; never fail it.
        return {"services": {}, "posts": 0, "unavailable": True}
