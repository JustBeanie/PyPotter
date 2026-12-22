from datetime import datetime

from pydantic import BaseModel, Field

# Covers the largest configurable image (20 MiB) as a data URL. The configured
# image and request body limits still apply.
MAX_IMAGE_BASE64_LENGTH = 28_000_000


class RecognitionRequest(BaseModel):
    spell: str | None = Field(default=None, max_length=64)
    image_base64: str | None = Field(default=None, max_length=MAX_IMAGE_BASE64_LENGTH)


class CameraRecognitionRequest(BaseModel):
    image_base64: str = Field(min_length=1, max_length=MAX_IMAGE_BASE64_LENGTH)


class InstanceResponse(BaseModel):
    instance_id: str
    mqtt_topic_prefix: str | None
    max_image_bytes: int
    max_request_body_bytes: int


class TrainingRequest(BaseModel):
    name: str = Field(min_length=1, max_length=64)
    images: list[str] = Field(min_length=1, max_length=5)


class TrainingResponse(BaseModel):
    spell: str
    added: int


class RecognitionResponse(BaseModel):
    id: int
    spell: str
    confidence: float | None
    source: str
    created_at: datetime


class HistoryResponse(BaseModel):
    items: list[RecognitionResponse]
