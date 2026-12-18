import http from 'node:http';
import type { ServeHandlerOptions } from '@novu/framework';
import { Client, serve } from '@novu/framework/express';
import express from 'express';

export class TestBridgeServer {
  private server: express.Express;
  private app: http.Server;
  private port: number;
  private isServerRunning = false;

  constructor(port = 49999) {
    this.port = port;
  }

  get serverPath() {
    return `http://0.0.0.0:${this.port}`;
  }

  /**
   * Serves the workflows the way a customer's production bridge does: every request must carry a `novu-signature` v2
   * made with `secretKey`, the API key of the environment Novu signs for.
   */
  async start(options: Pick<ServeHandlerOptions, 'workflows' | 'agents'> & { secretKey: string }) {
    if (this.isServerRunning) {
      await this.stop();
    }

    // Check if port is in use
    await new Promise((resolve, reject) => {
      const testServer = http.createServer();
      testServer.once('error', (err: NodeJS.ErrnoException) => {
        if (err.code === 'EADDRINUSE') {
          reject(new Error(`Port ${this.port} is already in use`));
        } else {
          reject(err);
        }
      });
      testServer.once('listening', () => {
        testServer.close();
        resolve(true);
      });
      testServer.listen(this.port);
    });

    this.server = express();
    this.server.use(express.json());

    // Error handling middleware
    this.server.use((err: Error, _req: express.Request, res: express.Response, _next: express.NextFunction) => {
      res.status(500).json({
        error: 'Internal Server Error',
        message: err.message,
        stack: err.stack,
      });
    });

    // Serve Novu workflows
    const client = new Client({ secretKey: options.secretKey, strictAuthentication: true, requireSignatureV2: true });
    this.server.use(serve({ client, workflows: options.workflows, agents: options.agents }));

    return new Promise<void>((resolve, reject) => {
      this.app = this.server.listen(this.port, () => {
        this.isServerRunning = true;
        resolve();
      });

      // Handle initial connection errors
      this.app.on('error', (error: Error) => {
        this.isServerRunning = false;
        reject(error);
      });

      this.app.on('close', () => {
        this.isServerRunning = false;
      });
    });
  }

  async stop() {
    if (this.app && this.isServerRunning) {
      return new Promise<void>((resolve) => {
        this.app.close(() => {
          this.isServerRunning = false;
          resolve();
        });
      });
    }

    return Promise.resolve();
  }
}
