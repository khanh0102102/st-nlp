FROM node:26-alpine AS frontend-base

WORKDIR /workspace

COPY frontend/ ./
RUN if [ -f package-lock.json ]; then \
      npm ci --no-audit --no-fund; \
    else \
      npm install --no-audit --no-fund; \
    fi

FROM frontend-base AS development

EXPOSE 5173
CMD ["npm", "run", "dev"]

FROM frontend-base AS test

CMD ["npm", "run", "check"]

FROM frontend-base AS build

ARG VITE_MAP_TILE_URL
ARG VITE_MAP_TILE_ATTRIBUTION
ARG VITE_MAP_MAX_ZOOM=19
ENV VITE_MAP_TILE_URL=${VITE_MAP_TILE_URL}
ENV VITE_MAP_TILE_ATTRIBUTION=${VITE_MAP_TILE_ATTRIBUTION}
ENV VITE_MAP_MAX_ZOOM=${VITE_MAP_MAX_ZOOM}

RUN npm run build

FROM nginx:stable-alpine3.24

COPY docker/nginx.conf /etc/nginx/conf.d/default.conf
COPY --from=build /workspace/dist /usr/share/nginx/html

EXPOSE 80
