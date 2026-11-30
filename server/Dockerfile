FROM node:26-trixie-slim AS build

WORKDIR /app

COPY ./server/package*.json ./
RUN npm ci

COPY ./server/ .
RUN npm run build && npm prune --omit=dev


FROM node:26-trixie-slim

ENV NODE_ENV=production
WORKDIR /app

COPY --from=build /app/package.json ./
COPY --from=build /app/node_modules ./node_modules
COPY --from=build /app/build ./build
COPY --from=build /app/admin ./admin

CMD [ "node", "build/js/index.js" ]
