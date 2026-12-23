import prettier from 'eslint-config-prettier';
import path from 'node:path';
import js from '@eslint/js';
import svelte from 'eslint-plugin-svelte';
import { defineConfig, includeIgnoreFile } from 'eslint/config';
import globals from 'globals';
import ts from 'typescript-eslint';

const gitignorePath = path.resolve(import.meta.dirname, '.gitignore');

export default defineConfig(
	includeIgnoreFile(gitignorePath),
	js.configs.recommended,
	ts.configs.recommendedTypeChecked,
	svelte.configs.recommended,
	prettier,
	svelte.configs.prettier,
	{
		languageOptions: {
			parserOptions: { projectService: true },
			globals: { ...globals.browser, ...globals.node }
		},
		rules: {
			// typescript-eslint strongly recommend that you do not use the no-undef lint rule on TypeScript projects.
			// see: https://typescript-eslint.io/troubleshooting/faqs/eslint/#i-get-errors-from-the-no-undef-rule-about-global-variables-not-being-defined-even-though-there-are-no-typescript-errors
			'no-undef': 'off'
		}
	},
	{
		files: ['**/*.svelte', '**/*.svelte.ts', '**/*.svelte.js'],
		languageOptions: {
			parserOptions: {
				projectService: true,
				extraFileExtensions: ['.svelte'],
				parser: ts.parser
			}
		}
	},
	{
		// Tenancy rule (CLAUDE.md rule 1): only the data layer touches the database. Everything
		// else calls data-layer functions, which require a photographer ID.
		files: ['**/*.{js,ts,svelte}'],
		// Exceptions work on the schema itself or are tests, never app code: drizzle-kit's
		// config, the deploy scripts (migrations, invites, remaking previews), the test-database reset, and
		// database tests that check rows directly.
		ignores: [
			'src/lib/server/data/**',
			'drizzle.config.ts',
			'scripts/migrate.js',
			'scripts/invite.js',
			'scripts/remake-previews.js',
			'**/*.db.test.ts',
			'src/test/**',
			'e2e/**'
		],
		rules: {
			'no-restricted-imports': [
				'error',
				{
					patterns: [
						{
							group: ['drizzle-orm', 'drizzle-orm/*', 'mysql2', 'mysql2/*'],
							message: 'Database access belongs in src/lib/server/data.'
						},
						{
							group: ['**/server/data/db', '**/server/data/db.ts', '**/server/data/schema*'],
							message: 'Import data-layer functions from #lib/server/data instead.'
						}
					]
				}
			]
		}
	}
);
