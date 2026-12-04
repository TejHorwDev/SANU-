import http from 'node:http';
import { logger } from '../utils/logger.js';

export interface HealthStatusSnapshot {
  readonly discordReady: boolean;
  readonly databaseConnected: boolean;
}

export interface HealthServerHandle {
  readonly port: number;
  close(): Promise<void>;
}

/**
 * Start a lightweight HTTP health server for Render Web Service checks.
 */
export function startHealthServer(
  port: number,
  getStatus: () => Promise<HealthStatusSnapshot> | HealthStatusSnapshot,
): Promise<HealthServerHandle> {
  return new Promise((resolve, reject) => {
    const server = http.createServer(async (req, res) => {
      const path = req.url?.split('?')[0] ?? '/';
      if (req.method === 'GET' && (path === '/health' || path === '/')) {
        try {
          const status = await getStatus();
          const body = JSON.stringify({
            ok: status.discordReady,
            service: 'sanu-bot',
            uptimeSeconds: Math.floor(process.uptime()),
            discordReady: status.discordReady,
            databaseConnected: status.databaseConnected,
          });
          res.writeHead(status.discordReady ? 200 : 503, {
            'Content-Type': 'application/json',
          });
          res.end(body);
        } catch {
          res.writeHead(500, { 'Content-Type': 'application/json' });
          res.end(JSON.stringify({ ok: false, service: 'sanu-bot' }));
        }
        return;
      }

      res.writeHead(404, { 'Content-Type': 'application/json' });
      res.end(JSON.stringify({ error: 'Not Found' }));
    });

    server.once('error', (error) => {
      reject(error);
    });

    server.listen(port, () => {
      const address = server.address();
      const boundPort = typeof address === 'object' && address ? address.port : port;
      logger.info('Health', `HTTP health server listening on port ${boundPort} (/health).`);
      resolve({
        port: boundPort,
        close() {
          return new Promise((resClose, rejClose) => {
            server.close((err) => {
              if (err) {
                rejClose(err);
                return;
              }
              resClose();
            });
          });
        },
      });
    });
  });
}
