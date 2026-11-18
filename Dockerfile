FROM node:24-bookworm-slim AS dependencies
WORKDIR /app
COPY package*.json prisma.config.ts tsconfig.json ./
COPY prisma ./prisma
RUN npm ci --ignore-scripts && npx prisma generate

FROM dependencies AS build
COPY . .
RUN npm run build

FROM node:24-bookworm-slim AS runtime
ENV NODE_ENV=production
WORKDIR /app
COPY --from=build /app/package*.json /app/prisma.config.ts ./
COPY --from=build /app/node_modules ./node_modules
COPY --from=build /app/dist ./dist
COPY --from=build /app/prisma ./prisma
USER node
CMD ["sh", "-c", "npx prisma migrate deploy && node dist/src/main.js"]
