import { createApp } from '../../app.js';
import type { AppInstance } from '../../app.js';

export type { AppInstance };

let appInstance: AppInstance | null = null;

export async function setupTestApp(): Promise<AppInstance> {
  // Clean up any previous instance
  if (appInstance) {
    appInstance.close();
    appInstance = null;
  }

  appInstance = await createApp({ dbPath: ':memory:' });
  return appInstance;
}

export async function teardownTestApp(): Promise<void> {
  if (appInstance) {
    appInstance.close();
    appInstance = null;
  }
}

export function getTestApp(): AppInstance {
  if (!appInstance) throw new Error('Test app not initialized. Call setupTestApp() first.');
  return appInstance;
}