// Each worker needs its own TypeScript loader for the source entry point.
import { register } from 'tsx/esm/api';
register();
await import('../src/backup-worker.ts');
