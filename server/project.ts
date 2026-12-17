import fs from 'node:fs';
import path from 'node:path';

// The platform is Melon QA; the application it tests is named in .env (APP_NAME, APP_DESCRIPTION). The API does not load
// .env itself, so read these two values from the shell first, else from the file.
export const PLATFORM_NAME = 'Melon QA';

function envValue(key: string): string {
  const v = process.env[key];
  if (v !== undefined) return v.trim();
  try {
    const line = fs.readFileSync(path.resolve(__dirname, '..', '.env'), 'utf8').match(new RegExp(`^${key}=(.*)$`, 'm'))?.[1] ?? '';
    return line.trim().replace(/^(['"])(.*)\1$/, '$2');
  } catch { return ''; }
}

/** The application under test, e.g. "Acme Portal"; '' when not set. */
export const appName = () => envValue('APP_NAME');

/** For reports and file names: the application's name, else the platform's. */
export const projectName = () => appName() || PLATFORM_NAME;

/** For AI prompts: "Acme Portal" (a web application) / the application under test (a web application). */
export const appLabel = () => `${appName() ? `"${appName()}"` : 'the application under test'} (${envValue('APP_DESCRIPTION') || 'a web application'})`;
