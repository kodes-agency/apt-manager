import { config } from 'dotenv'
import { defineConfig } from 'drizzle-kit'

config({ path: ['.env.local', '.env'] })

export default defineConfig({
  out: './drizzle',
  schema: [
    './src/platform/db/schema.ts',
    './src/platform/db/auth-schema.ts',
    // Each business area owns its tables.
    './src/modules/*/schema.ts',
  ],
  dialect: 'postgresql',
  // Only migrate and studio need it; generate reads the schema alone.
  dbCredentials: {
    url: process.env.DATABASE_URL ?? '',
  },
})
