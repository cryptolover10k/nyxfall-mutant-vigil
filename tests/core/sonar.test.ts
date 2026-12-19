import { describe, expect, it } from 'vitest';
import {
  SONAR_GATE_URL,
  fetchQualityGate,
  parseQualityGate,
  qualityGateUrl,
  skippedQualityGate,
} from '../../src/core/sonar.js';

function jsonResponse(payload: unknown, status = 200): Response {
  return new Response(JSON.stringify(payload), { status, headers: { 'content-type': 'application/json' } });
}

describe('parseQualityGate', () => {
  it('passes only when SonarCloud says OK', () => {
    const gate = parseQualityGate(
      {
        projectStatus: {
          status: 'OK',
          conditions: [
            { metric: 'new_coverage', operator: 'LESS_THAN', status: 'OK', actualValue: '82.3', errorThreshold: '80' },
          ],
        },
      },
      '2025-01-01T00:00:00.000Z',
    );
    expect(gate.status).toBe('OK');
    expect(gate.passing).toBe(true);
    expect(gate.failing).toEqual([]);
    expect(gate.conditions).toEqual([
      { metric: 'new_coverage', operator: 'LESS_THAN', status: 'OK', actualValue: '82.3', threshold: '80' },
    ]);
    expect(gate.fetchedAt).toBe('2025-01-01T00:00:00.000Z');
    expect(gate.reason).toContain('passing');
  });

  it('reports a failing gate with the failing conditions', () => {
    const gate = parseQualityGate({
      projectStatus: {
        status: 'ERROR',
        conditions: [
          { metric: 'new_coverage', operator: 'LESS_THAN', status: 'ERROR', actualValue: '42.0', errorThreshold: '80' },
          { metric: 'bugs', operator: 'GREATER_THAN', status: 'OK', actualValue: '0', errorThreshold: '0' },
        ],
      },
    });
    expect(gate.status).toBe('ERROR');
    expect(gate.passing).toBe(false);
    expect(gate.failing).toEqual(['new_coverage 42.0 (LESS_THAN 80, status ERROR)']);
    expect(gate.reason).toContain('failing');
  });

  it('does not claim a pass when SonarCloud has no result for the branch', () => {
    const gate = parseQualityGate({ projectStatus: { status: 'NONE' } });
    expect(gate.status).toBe('NONE');
    expect(gate.passing).toBe(false);
    expect(gate.reason).toContain('no quality gate result');
  });

  it('flags a response without projectStatus as UNKNOWN', () => {
    const gate = parseQualityGate({ errors: [{ msg: 'Component not found' }] });
    expect(gate.status).toBe('UNKNOWN');
    expect(gate.passing).toBe(false);
    expect(gate.reason).toContain('projectStatus.status');
  });

  it('falls back to UNKNOWN for an unrecognised status', () => {
    const gate = parseQualityGate({ projectStatus: { status: 'WEIRD' } });
    expect(gate.status).toBe('UNKNOWN');
    expect(gate.passing).toBe(false);
    expect(gate.reason).toContain('WEIRD');
  });
});

describe('fetchQualityGate', () => {
  it('targets the configured project and branch', () => {
    expect(qualityGateUrl()).toBe(`${SONAR_GATE_URL}?projectKey=cryptolover10k_nyxfall-mutant-vigil&branch=main`);
    const custom = qualityGateUrl({ projectKey: 'proj', branch: 'dev' });
    expect(custom).toContain('projectKey=proj');
    expect(custom).toContain('branch=dev');
  });

  it('returns the parsed gate from a stubbed response', async () => {
    let requested = '';
    const fetchImpl = (async (input: unknown) => {
      requested = String(input);
      return jsonResponse({ projectStatus: { status: 'OK', conditions: [] } });
    }) as unknown as typeof fetch;
    const gate = await fetchQualityGate({
      projectKey: 'proj',
      fetchImpl,
      now: new Date('2025-02-02T00:00:00.000Z'),
    });
    expect(requested).toContain('projectKey=proj');
    expect(gate.status).toBe('OK');
    expect(gate.passing).toBe(true);
    expect(gate.fetchedAt).toBe('2025-02-02T00:00:00.000Z');
  });

  it('turns an HTTP failure into an UNKNOWN gate instead of throwing', async () => {
    const fetchImpl = (async () => jsonResponse({ errors: [] }, 500)) as unknown as typeof fetch;
    const gate = await fetchQualityGate({ fetchImpl });
    expect(gate.status).toBe('UNKNOWN');
    expect(gate.passing).toBe(false);
    expect(gate.error).toBe('HTTP 500');
    expect(gate.reason).toContain('HTTP 500');
    expect(gate.fetchedAt).toBeDefined();
  });

  it('turns a transport failure into an UNKNOWN gate instead of throwing', async () => {
    const fetchImpl = (async () => {
      throw new Error('getaddrinfo ENOTFOUND sonarcloud.io');
    }) as unknown as typeof fetch;
    const gate = await fetchQualityGate({ fetchImpl });
    expect(gate.status).toBe('UNKNOWN');
    expect(gate.passing).toBe(false);
    expect(gate.reason).toContain('ENOTFOUND');
  });

  it('records a skipped gate as not passing', () => {
    const gate = skippedQualityGate('not queried (--skip-sonar)');
    expect(gate.status).toBe('UNKNOWN');
    expect(gate.passing).toBe(false);
    expect(gate.reason).toBe('not queried (--skip-sonar)');
  });
});
