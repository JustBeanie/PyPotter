FROM node:26-bookworm-slim AS frontend-build
WORKDIR /frontend
RUN npm install --global pnpm@11.19.0
COPY frontend/package.json frontend/pnpm-lock.yaml frontend/pnpm-workspace.yaml ./
RUN pnpm install --frozen-lockfile
COPY frontend/ ./
RUN pnpm run build

FROM python:3.15-slim AS requirements
WORKDIR /build
RUN python -m pip install --no-cache-dir uv
COPY pyproject.toml uv.lock ./
RUN uv export --frozen --no-dev --no-emit-project --output-file requirements.txt

FROM python:3.15-slim AS runtime
ENV PYTHONDONTWRITEBYTECODE=1 PYTHONUNBUFFERED=1 PYPOTTER_DATA_DIR=/data PYPOTTER_DATABASE_URL=sqlite:////data/pypotter.db PYPOTTER_TRAINING_DIR=/data/Training
WORKDIR /app
RUN apt-get update && apt-get upgrade --yes --no-install-recommends && rm -rf /var/lib/apt/lists/*
RUN groupadd --system pypotter && useradd --system --gid pypotter --home-dir /app pypotter
COPY --from=requirements /build/requirements.txt ./
RUN python -m pip install --no-cache-dir -r requirements.txt
COPY pyproject.toml README.md LICENSE ./
COPY pypotter/ ./pypotter/
COPY PyPotter.py HassApi.py CountsPerSec.py ./
COPY Training/ ./Training/
COPY --from=frontend-build /pypotter/static/ ./pypotter/static/
RUN python -m pip install --no-cache-dir --no-deps . && python -m pip uninstall --yes pip
RUN mkdir -p /data && chown -R pypotter:pypotter /app /data
USER pypotter
VOLUME ["/data"]
EXPOSE 8000
CMD ["pypotter", "web", "--host", "0.0.0.0"]
