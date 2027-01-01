# The public version of the game behind a small web server on port 8080. Build it from the repository's root:
#   docker build -f web/Dockerfile --build-arg SOURCE_URL=https://... -t frets-on-fire .

# The result is the same for every processor, so this part runs only once
FROM --platform=$BUILDPLATFORM node:22-alpine AS build
WORKDIR /repo/web
COPY web/package.json web/package-lock.json ./
RUN npm ci --no-audit --no-fund
COPY copying.txt /repo/
COPY data /repo/data
COPY web ./
RUN npm run typecheck && npm test
ARG SOURCE_URL
RUN SOURCE_URL="$SOURCE_URL" npm run build

FROM nginxinc/nginx-unprivileged:1.30-alpine-slim
COPY web/nginx.conf /etc/nginx/conf.d/default.conf
COPY --from=build /repo/web/dist /usr/share/nginx/html
