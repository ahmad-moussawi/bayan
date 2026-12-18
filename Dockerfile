# Stage 1: Build Angular frontend
FROM node:22-alpine AS frontend-builder
WORKDIR /src/frontend
COPY frontend/package*.json ./
RUN npm ci
COPY frontend/ ./
RUN npm run build

# Stage 2: Build pure-Go static binary with embedded frontend
FROM golang:1.26-alpine AS backend-builder
WORKDIR /src/backend
COPY backend/go.mod backend/go.sum ./
RUN go mod download
COPY backend/ ./
RUN rm -rf internal/web/dist/* && mkdir -p internal/web/dist
COPY --from=frontend-builder /src/frontend/dist/bayan/browser/ ./internal/web/dist/
ARG VERSION=0.1.0-dev
ARG COMMIT=none
ARG BUILD_DATE=unknown
RUN CGO_ENABLED=0 go build -trimpath \
    -ldflags="-s -w -X bayan/internal/version.Version=${VERSION} -X bayan/internal/version.Commit=${COMMIT} -X bayan/internal/version.BuildDate=${BUILD_DATE}" \
    -o /out/bayan ./cmd/bayan

# Stage 3: Minimal distroless runtime image
FROM gcr.io/distroless/static-debian12:nonroot
COPY --from=backend-builder /out/bayan /bayan
EXPOSE 8080
ENTRYPOINT ["/bayan", "--mode=server", "--addr=0.0.0.0:8080"]
