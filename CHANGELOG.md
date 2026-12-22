# Changelog

## Unreleased

- Added optional API token authentication, plus instance and camera recognition endpoints for the Home Assistant integration.
- Fixed image recognition on fresh Docker and wheel installs, which shipped without the starter training images.
- Fixed `pypotter migrate` outside a source checkout and on databases the web app had already created.
- Fixed the Compose MQTT broker, which refused every client. It now uses the MQTT credentials from `.env`.
- Fixed the web app on phones, and several cases where a cast used a different spell or image than the one shown.
- Fixed the camera script crashing on the first frame with the default arguments and headless OpenCV.
- Home Assistant redirects are now reported as failures instead of successful casts.
- Unreachable MQTT brokers and cameras are now logged, without credentials.
- Camera and web recognition now share one training cache.
- The Docker image now installs the dependency versions in `uv.lock`.

## 2.1.0 - 2026-11-19

- See the [2.1.0 release notes](https://github.com/JustBeanie/PyPotter/releases/tag/v2.1.0).

## 2.0.0 - 2026-09-05

- Added a FastAPI `/api/v1` application with health/readiness checks and SQLite-backed recognition history.
- Added a React/TypeScript/Vite web client and a compiled static fallback for portable deployments.
- Added Docker Compose, migration scaffolding, CI, and regression coverage.
- Added direct MQTT event publishing with retained Home Assistant MQTT device discovery.
- Updated the frontend toolchain and supported dependency floors, while keeping the OpenCV 5 upgrade deferred.
- Kept the original `PyPotter.py`, `HassApi.py`, and `CountsPerSec.py` modules available for the camera workflow.
