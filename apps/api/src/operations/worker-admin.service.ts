import { Injectable, NotFoundException, ServiceUnavailableException } from '@nestjs/common';

export interface WorkerDeadLetter {
  id: string;
  topic: string;
  payload: Record<string, unknown>;
  receivedAt: string;
  attempts: number;
  error: string;
  failedAt: string;
}

export interface WorkerDeadLetterPage {
  items: WorkerDeadLetter[];
  total: number;
  offset: number;
  limit: number;
  stats: {
    queued: number;
    delivered: number;
    retries: number;
    dropped: number;
    deadLetters: number;
  };
}

@Injectable()
export class WorkerAdminService {
  private readonly baseUrl = (process.env.WORKER_ADMIN_URL ?? 'http://127.0.0.1:3101').replace(
    /\/$/,
    ''
  );
  private readonly secret = process.env.WORKER_ADMIN_SECRET?.trim() ?? '';

  listDeadLetters(offset?: string, limit?: string) {
    const safeOffset = this.integer(offset, 0, 0, 100_000);
    const safeLimit = this.integer(limit, 50, 1, 100);
    return this.request<WorkerDeadLetterPage>(
      `/dead-letters?offset=${safeOffset}&limit=${safeLimit}`
    );
  }

  replayDeadLetter(id: string) {
    return this.request<{ replayed: number }>(`/dead-letters/${encodeURIComponent(id)}/replay`, {
      method: 'POST'
    });
  }

  replayAllDeadLetters() {
    return this.request<{ replayed: number }>('/dead-letters/replay-all', { method: 'POST' });
  }

  deleteDeadLetter(id: string) {
    return this.request<{ deleted: number }>(`/dead-letters/${encodeURIComponent(id)}`, {
      method: 'DELETE'
    });
  }

  clearDeadLetters() {
    return this.request<{ deleted: number }>('/dead-letters', { method: 'DELETE' });
  }

  private async request<T>(path: string, init: RequestInit = {}): Promise<T> {
    if (!this.secret) {
      throw new ServiceUnavailableException(
        'Interfejs administracyjny workera nie jest skonfigurowany.'
      );
    }

    let response: Response;
    try {
      response = await fetch(`${this.baseUrl}${path}`, {
        ...init,
        headers: { Authorization: `Bearer ${this.secret}` },
        signal: AbortSignal.timeout(5_000)
      });
    } catch {
      throw new ServiceUnavailableException('Worker MQTT jest chwilowo niedostępny.');
    }

    if (response.status === 404) {
      throw new NotFoundException('Wpis DLQ nie istnieje.');
    }
    if (!response.ok) {
      throw new ServiceUnavailableException(`Worker MQTT odrzucił operację (${response.status}).`);
    }
    return response.json() as Promise<T>;
  }

  private integer(raw: string | undefined, fallback: number, minimum: number, maximum: number) {
    const parsed = Number(raw);
    return Number.isInteger(parsed) ? Math.min(maximum, Math.max(minimum, parsed)) : fallback;
  }
}
