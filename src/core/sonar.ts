/**
 * SonarCloud quality gate lookup.
 *
 * The gate is reported, never asserted: `NONE` (no analysis for this branch yet) and
 * `ERROR` both mean "not passing", and a network failure becomes `UNKNOWN` with the
 * error attached. `passing` is only true when SonarCloud itself says OK.
 */

export const DEFAULT_SONAR_PROJECT_KEY = 'cryptolover10k_nyxfall-mutant-vigil';
export const DEFAULT_SONAR_BRANCH = 'main';
export const SONAR_GATE_URL = 'https://sonarcloud.io/api/qualitygates/project_status';
export const DEFAULT_SONAR_TIMEOUT_MS = 15_000;

export type GateStatus = 'OK' | 'ERROR' | 'NONE' | 'UNKNOWN';

export interface SonarCondition {
  readonly metric: string;
  readonly operator: string;
  readonly status: string;
  readonly actualValue?: string;
  readonly threshold?: string;
  readonly warningThreshold?: string;
}

export interface SonarGate {
  readonly status: GateStatus;
  readonly conditions: readonly SonarCondition[];
  readonly failing: readonly string[];
  readonly passing: boolean;
  readonly reason: string;
  readonly fetchedAt?: string;
  readonly error?: string;
}

interface RawCondition {
  readonly metric?: unknown;
  readonly operator?: unknown;
  readonly status?: unknown;
  readonly actualValue?: unknown;
  readonly errorThreshold?: unknown;
  readonly warningThreshold?: unknown;
}

interface RawPayload {
  readonly projectStatus?: {
    readonly status?: unknown;
    readonly conditions?: readonly RawCondition[];
  };
}

function text(value: unknown): string | undefined {
  if (typeof value === 'string') return value;
  if (typeof value === 'number') return String(value);
  return undefined;
}

function normaliseCondition(raw: RawCondition): SonarCondition {
  const actualValue = text(raw.actualValue);
  const threshold = text(raw.errorThreshold);
  const warningThreshold = text(raw.warningThreshold);
  return {
    metric: text(raw.metric) ?? 'unknown',
    operator: text(raw.operator) ?? '?',
    status: text(raw.status) ?? 'UNKNOWN',
    ...(actualValue !== undefined ? { actualValue } : {}),
    ...(threshold !== undefined ? { threshold } : {}),
    ...(warningThreshold !== undefined ? { warningThreshold } : {}),
  };
}

function describeCondition(condition: SonarCondition): string {
  const actual = condition.actualValue ?? '?';
  const threshold = condition.threshold ?? '?';
  return `${condition.metric} ${actual} (${condition.operator} ${threshold}, status ${condition.status})`;
}

function gateStatus(value: unknown): GateStatus {
  return value === 'OK' || value === 'ERROR' || value === 'NONE' ? value : 'UNKNOWN';
}

/** Pure parser for `api/qualitygates/project_status`; no network, safe to unit test. */
export function parseQualityGate(payload: unknown, fetchedAt?: string): SonarGate {
  const statusPayload = typeof payload === 'object' && payload !== null ? (payload as RawPayload).projectStatus : undefined;
  if (!statusPayload) {
    return {
      status: 'UNKNOWN',
      conditions: [],
      failing: [],
      passing: false,
      reason: 'the Sonar response did not include projectStatus.status',
      ...(fetchedAt ? { fetchedAt } : {}),
    };
  }
  const conditions = (statusPayload.conditions ?? []).map(normaliseCondition);
  const failing = conditions.filter((condition) => condition.status !== 'OK').map(describeCondition);
  const status = gateStatus(statusPayload.status);
  const reason = describeStatus(status, failing, text(statusPayload.status) ?? 'unknown');
  return {
    status,
    conditions,
    failing,
    passing: status === 'OK' && failing.length === 0,
    reason,
    ...(fetchedAt ? { fetchedAt } : {}),
  };
}

function describeStatus(status: GateStatus, failing: readonly string[], reported: string): string {
  switch (status) {
    case 'OK':
      return 'SonarCloud reports the quality gate as passing';
    case 'ERROR':
      return `SonarCloud reports the quality gate as failing${failing.length > 0 ? `: ${failing.join('; ')}` : ''}`;
    case 'NONE':
      return 'SonarCloud reports no quality gate result for this project/branch (status NONE), so no pass is claimed';
    default:
      return `SonarCloud reported an unrecognised gate status ${JSON.stringify(reported)}`;
  }
}

/** A gate that was not queried; reported as not passing rather than omitted. */
export function skippedQualityGate(reason: string): SonarGate {
  return { status: 'UNKNOWN', conditions: [], failing: [], passing: false, reason };
}

export interface QualityGateQuery {
  readonly projectKey?: string;
  readonly branch?: string;
  readonly token?: string;
  readonly timeoutMs?: number;
  readonly fetchImpl?: typeof fetch;
  readonly now?: Date;
}

export function qualityGateUrl(query: Pick<QualityGateQuery, 'projectKey' | 'branch'> = {}): string {
  const projectKey = query.projectKey ?? DEFAULT_SONAR_PROJECT_KEY;
  const branch = query.branch ?? DEFAULT_SONAR_BRANCH;
  const params = new URLSearchParams({ projectKey, branch });
  return `${SONAR_GATE_URL}?${params.toString()}`;
}

/** Fetches the gate; a transport or HTTP failure is reported as UNKNOWN, never thrown. */
export async function fetchQualityGate(query: QualityGateQuery = {}): Promise<SonarGate> {
  const fetchedAt = (query.now ?? new Date()).toISOString();
  const doFetch = query.fetchImpl ?? fetch;
  const token = query.token ?? process.env.SONAR_TOKEN;
  const headers: Record<string, string> = { accept: 'application/json' };
  if (token) headers.authorization = `Basic ${Buffer.from(`${token}:`).toString('base64')}`;
  try {
    const response = await doFetch(qualityGateUrl(query), {
      headers,
      signal: AbortSignal.timeout(query.timeoutMs ?? DEFAULT_SONAR_TIMEOUT_MS),
    });
    if (!response.ok) {
      return {
        ...skippedQualityGate(`SonarCloud returned HTTP ${response.status}; the gate result is unknown`),
        fetchedAt,
        error: `HTTP ${response.status}`,
      };
    }
    return parseQualityGate(await response.json(), fetchedAt);
  } catch (error) {
    return {
      ...skippedQualityGate(`could not reach SonarCloud: ${error instanceof Error ? error.message : String(error)}`),
      fetchedAt,
      error: error instanceof Error ? error.message : String(error),
    };
  }
}
