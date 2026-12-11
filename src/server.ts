import { app } from './app.js';
import { appConfig } from './config/env.config.js';
import { logger, safeErrorFields } from './config/logger.js';
import { connectDatabase, disconnectDatabase } from './database/connection.js';
import { createOverdueReminders } from './services/overdue-reminders.js';

async function start(): Promise<void> {
  const { port } = appConfig();
  await connectDatabase();
  let reminderTask: Promise<void> | undefined;
  const runReminders = async () => {
    if (reminderTask) return;
    reminderTask = (async () => {
      try { await createOverdueReminders(); } catch (error) { logger.error({ event: 'overdue_reminders_failed', ...safeErrorFields(error) }, 'Overdue reminders failed'); }
    })();
    try { await reminderTask; } finally { reminderTask = undefined; }
  };
  void runReminders();
  const reminderTimer = setInterval(() => { void runReminders(); }, 5 * 60_000);
  reminderTimer.unref();
  const server = app.listen(port, process.env.BIND_ADDRESS || '0.0.0.0', () => logger.info({ event: 'server_listening', port }, 'Process Hub API listening'));
  server.on('error', error => {
    logger.fatal({ event: 'server_error', ...safeErrorFields(error) }, 'HTTP server failed');
    void disconnectDatabase().catch(() => undefined).finally(() => { process.exitCode = 1; });
  });
  let stopping = false;
  async function shutdown(signal: string): Promise<void> {
    if (stopping) return;
    stopping = true;
    clearInterval(reminderTimer);
    logger.info({ event: 'shutdown', signal }, 'Shutting down');
    const deadline = setTimeout(() => process.exit(1), 10_000);
    deadline.unref();
    server.close(async error => {
      try { if (reminderTask) await reminderTask; await disconnectDatabase(); } catch { process.exitCode = 1; }
      if (error) process.exitCode = 1;
      clearTimeout(deadline);
    });
  }
  process.once('SIGINT', () => void shutdown('SIGINT'));
  process.once('SIGTERM', () => void shutdown('SIGTERM'));
}
start().catch(error => {
  logger.fatal({ event: 'startup_failed', ...safeErrorFields(error) }, 'Unable to start Process Hub API');
  process.exitCode = 1;
});
