# VoidLink web image: build the Vite app, then serve it with nginx.
FROM node:22-bookworm-slim AS build

WORKDIR /app
COPY package.json package-lock.json tsconfig.base.json ./
COPY packages/shared/package.json packages/shared/package.json
COPY apps/web/package.json apps/web/package.json
COPY apps/server/package.json apps/server/package.json
RUN npm ci

COPY packages/shared packages/shared
COPY apps/web apps/web
# Relative /v1 URLs by default, so nginx can proxy on the same HTTPS origin.
RUN npm run build -w @voidlink/web

FROM nginx:1.27-alpine
# The official nginx entrypoint fills ${PUBLIC_HOST} into the template before it
# starts, so the CSP names the real Tailscale host instead of a wildcard.
COPY docker/nginx.conf /etc/nginx/templates/default.conf.template
COPY --from=build /app/apps/web/dist /usr/share/nginx/html
EXPOSE 80
