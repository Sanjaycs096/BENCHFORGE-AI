import crypto from 'node:crypto';
import { SCHEMA_VERSION } from '../../shared/constants/index.ts';
import { assertValidContract } from '../../shared/schemas/index.ts';
import type {
  ActivityEvent,
  ActivitySeverity,
  LifecycleState,
} from '../../shared/types/index.ts';
import { redactSecrets } from '../config/FactoryConfigService.ts';
import { AtomicStorage } from '../storage/AtomicStorage.ts';

export interface LogActivityInput {
  runId?: string;
  operation: string;
  component: ActivityEvent['component'];
  severity?: ActivitySeverity;
  status: LifecycleState;
  durationMs?: number | null;
  message: string;
  errorMessage?: string | null;
  metadata?: Record<string, unknown>;
}

export interface ActivityQueryOptions {
  search?: string;
  severity?: ActivitySeverity | 'ALL';
  component?: ActivityEvent['component'] | 'ALL';
  page?: number;
  pageSize?: number;
}

const ACTIVITY_REL_PATH = 'evidence/activity-log.json';
const MAX_STORED_EVENTS = 1000;

export class ActivityLogger {
  private readonly storage: AtomicStorage;
  private writeQueue: Promise<void> = Promise.resolve();

  constructor(storage: AtomicStorage) {
    this.storage = storage;
  }

  public async listAll(): Promise<ActivityEvent[]> {
    const items = await this.storage.readJson<ActivityEvent[]>(ACTIVITY_REL_PATH);
    return Array.isArray(items) ? items : [];
  }

  public async log(input: LogActivityInput): Promise<ActivityEvent> {
    const event: ActivityEvent = {
      schemaVersion: SCHEMA_VERSION,
      eventId: crypto.randomUUID(),
      timestamp: new Date().toISOString(),
      runId: input.runId ?? `run-${crypto.randomUUID().slice(0, 8)}`,
      operation: input.operation,
      component: input.component,
      severity: input.severity ?? (input.status === 'FAILED' ? 'ERROR' : 'INFO'),
      status: input.status,
      durationMs: input.durationMs ?? null,
      message: redactSecrets(input.message),
      errorMessage: input.errorMessage ? redactSecrets(input.errorMessage) : null,
      ...(input.metadata ? { metadata: input.metadata } : {}),
    };
    assertValidContract('ActivityEvent', event);

    const runAppend = this.writeQueue.then(async () => {
      const existing = await this.listAll();
      const updated = [event, ...existing].slice(0, MAX_STORED_EVENTS);
      await this.storage.writeJsonAtomic(ACTIVITY_REL_PATH, updated);
    });
    this.writeQueue = runAppend.catch(() => {});
    await runAppend;

    return event;
  }

  public async query(options: ActivityQueryOptions = {}): Promise<{
    items: ActivityEvent[];
    total: number;
    page: number;
    pageSize: number;
    totalPages: number;
  }> {
    const all = await this.listAll();
    const search = (options.search ?? '').trim().toLowerCase();
    const severity = options.severity ?? 'ALL';
    const component = options.component ?? 'ALL';

    const filtered = all.filter((ev) => {
      if (severity !== 'ALL' && ev.severity !== severity) return false;
      if (component !== 'ALL' && ev.component !== component) return false;
      if (search) {
        const haystack = [
          ev.operation,
          ev.component,
          ev.message,
          ev.errorMessage ?? '',
          ev.runId,
          ev.status,
        ]
          .join(' ')
          .toLowerCase();
        if (!haystack.includes(search)) return false;
      }
      return true;
    });

    const pageSize = Math.max(1, Math.min(100, options.pageSize ?? 25));
    const total = filtered.length;
    const totalPages = Math.max(1, Math.ceil(total / pageSize));
    const page = Math.max(1, Math.min(totalPages, options.page ?? 1));
    const start = (page - 1) * pageSize;

    return {
      items: filtered.slice(start, start + pageSize),
      total,
      page,
      pageSize,
      totalPages,
    };
  }

  public async exportCsv(): Promise<string> {
    const events = await this.listAll();
    const headers = [
      'eventId',
      'timestamp',
      'runId',
      'operation',
      'component',
      'severity',
      'status',
      'durationMs',
      'message',
      'errorMessage',
    ];
    const escapeCell = (val: unknown): string => {
      const str = val === null || val === undefined ? '' : String(val);
      return `"${str.replace(/"/g, '""')}"`;
    };
    const rows = events.map((ev) =>
      [
        ev.eventId,
        ev.timestamp,
        ev.runId,
        ev.operation,
        ev.component,
        ev.severity,
        ev.status,
        ev.durationMs ?? '',
        ev.message,
        ev.errorMessage ?? '',
      ]
        .map(escapeCell)
        .join(','),
    );
    return [headers.join(','), ...rows].join('\n') + '\n';
  }
}
