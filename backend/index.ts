import {randomBytes} from 'node:crypto';
import {createOperation} from './server.ts';

const secure = process.env.NODE_ENV === 'production';
const configuredPassword = process.env.ADMIN_PASSWORD;
const publicOrigin = process.env.PUBLIC_ORIGIN || process.env.RENDER_EXTERNAL_URL;
if (secure && (!configuredPassword || configuredPassword.length < 16 || !publicOrigin?.startsWith('https://'))) {
  throw new Error('Production requires ADMIN_PASSWORD (at least 16 characters) and an HTTPS public origin.');
}
const password = configuredPassword || randomBytes(15).toString('base64url');
const host = process.env.HOST || '127.0.0.1';
const port = Number(process.env.PORT || 3000);
const operation = createOperation({password, secure, origin: publicOrigin, staticDir: process.env.GHOSTWIRE_STATIC_DIR});
operation.server.listen(port, host, () => {
  console.log(`Operation Ghostwire is listening on http://${host}:${port}`);
  if (!configuredPassword) console.log(`Temporary game master password: ${password}`);
});
