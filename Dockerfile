# One image for the API and the worker. Node 22 runs the TypeScript sources directly (type stripping).
FROM node:22-bookworm-slim@sha256:be979e5523c76fa4d5ca4ebd3099078f220aa47ec39c48ad5b5df9314debd6eb
WORKDIR /app
RUN npm install -g pnpm@10.28.0
COPY package.json pnpm-lock.yaml pnpm-workspace.yaml tsconfig.base.json ./
COPY packages packages
COPY apps apps
RUN pnpm install --frozen-lockfile --prod && node --version
USER node
ENV NODE_ENV=production
CMD ["node", "apps/api/src/server.ts"]
