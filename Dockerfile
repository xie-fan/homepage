FROM node:24-alpine AS web
WORKDIR /src
COPY package.json package-lock.json ./
RUN npm ci --no-audit --no-fund
COPY index.html newtab.html tsconfig.json vite.config.ts vite.extension.config.ts ./
COPY extension ./extension
COPY web ./web
RUN npm run build && npm run build:ext

FROM golang:1.26-alpine AS api
WORKDIR /src
COPY go.mod go.sum ./
RUN go mod download
COPY server.go metadata.go ./
RUN CGO_ENABLED=0 go build -trimpath -ldflags="-s -w" -o /homepage .

FROM alpine:3.23
RUN apk add --no-cache ca-certificates && addgroup -g 10001 app && adduser -D -u 10001 -G app app && mkdir /data && chown app:app /data
WORKDIR /app
COPY --from=api /homepage ./homepage
COPY --from=web /src/dist ./dist
COPY --from=web /src/dist-ext ./dist-ext
ENV LISTEN_ADDR=0.0.0.0:8080 DB_PATH=/data/homepage.db
USER app
VOLUME /data
EXPOSE 8080
HEALTHCHECK --interval=30s --timeout=3s --start-period=10s CMD wget -q -O /dev/null http://127.0.0.1:8080/api/health || exit 1
CMD ["./homepage"]
