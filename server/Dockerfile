FROM node:22-bookworm-slim

WORKDIR /app

COPY ./server/package*.json ./
RUN npm ci

## Bundle app source
COPY ./server/ .

# Node.js App
RUN npm run build && npm prune --omit=dev

# Run app
CMD [ "npm", "run", "start"]
