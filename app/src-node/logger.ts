import winston from 'winston';
import * as os from 'os';
import * as path from 'path';

export function createLogger(label: string) {
  return winston.createLogger({
    level: process.env.LOG_LEVEL || 'info',
    format: winston.format.combine(
      winston.format.label({ label }),
      winston.format.timestamp(),
      winston.format.printf(({ timestamp, label, level, message, ...meta }) => {
        const metaStr = Object.keys(meta).length ? JSON.stringify(meta) : '';
        return `[${timestamp}] [${label}] ${level.toUpperCase()}: ${message} ${metaStr}`;
      })
    ),
    transports: [
      new winston.transports.Console({ stderrLevels: ['error', 'warn', 'info', 'debug'] }),
      new winston.transports.File({
        filename: path.join(os.tmpdir(), 'copilot-sidecar.log'),
        maxsize: 5242880, // 5MB
        maxFiles: 3,
      }),
    ],
  });
}
