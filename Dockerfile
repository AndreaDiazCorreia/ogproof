FROM node:24-slim AS web
WORKDIR /app
COPY package.json package-lock.json .npmrc ./
RUN npm ci
COPY vite.config.ts tsconfig.json ./
COPY src ./src
RUN npx vite build

FROM node:24-slim
WORKDIR /app
ENV NODE_ENV=production
ENV OGPROOF_WEB_DIR=/app/dist
COPY package.json package-lock.json .npmrc ./
RUN npm ci --omit=dev
COPY src ./src
COPY --from=web /app/dist ./dist
EXPOSE 3000
CMD ["node", "src/server/index.ts"]
