import { createApp } from './app.js';
import { createWorkersPlatform } from './platform.js';
import { betterAuthSession } from './session.js';

export default createApp(createWorkersPlatform, betterAuthSession);
