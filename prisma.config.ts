import { defineConfig } from 'prisma/config';

export default defineConfig({
  schema: 'apps/server/prisma/schema.prisma',
  migrations: {
    path: 'apps/server/prisma/migrations',
    seed: 'tsx apps/server/prisma/seed.ts',
  },
  datasource: {
    url: process.env.DATABASE_URL ?? '',
  },
});
