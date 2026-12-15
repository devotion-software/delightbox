import 'dotenv/config';
import { defineConfig } from 'drizzle-kit';

const url = process.env.DATABASE_URL;
if (!url) throw new Error('DATABASE_URL is not set (copy .env.example to .env)');

// Drizzle has no MariaDB dialect; MariaDB speaks MySQL. Use `generate` + `migrate` only,
// never `push`: drizzle-kit has known MariaDB bugs there. See docs/DECISIONS.md.
export default defineConfig({
	dialect: 'mysql',
	schema: './src/lib/server/data/schema.ts',
	out: './drizzle',
	dbCredentials: { url },
	strict: true,
	verbose: true
});
