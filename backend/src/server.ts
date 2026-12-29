import { createApp } from './app.js';

// The local MVP is deliberately unavailable on external interfaces.
createApp().listen(3000, '127.0.0.1');
