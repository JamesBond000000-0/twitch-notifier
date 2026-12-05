FROM oven/bun:1.3.10
WORKDIR /app
COPY package.json bun.lock ./
RUN bun install --frozen-lockfile --production
COPY src ./src
COPY locales ./locales
COPY migrations ./migrations
COPY tsconfig.json ./
RUN mkdir -p /data && chown bun:bun /data
USER bun
ENV NODE_ENV=production HOST=0.0.0.0 PORT=3000 DATABASE_PATH=/data/notifier.sqlite
EXPOSE 3000
CMD ["bun", "run", "src/vps/server.ts"]
