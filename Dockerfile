FROM node:20-alpine

WORKDIR /app

COPY package.json package-lock.json ./
RUN npm ci

COPY tsconfig.json ./
COPY src/ ./src/

RUN mkdir -p /app/data/uploads/chat/images /app/data/uploads/chat/videos \
    /app/data/uploads/chat/audios /app/data/uploads/chat/documents

USER node

EXPOSE 3001

CMD ["npx", "tsx", "watch", "src/index.ts"]