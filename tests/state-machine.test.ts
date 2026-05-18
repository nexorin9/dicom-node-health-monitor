import { NodeStateMachine } from '../src/models/NodeStateMachine';
import { DicomNode, DicomNodeStatus } from '../src/types/dicom';

describe('NodeStateMachine', () => {
  const createMockNode = (overrides?: Partial<DicomNode>): DicomNode => ({
    id: 'test-node-1',
    name: 'Test Node',
    hostname: 'localhost',
    port: 104,
    aeTitle: 'TEST_AE',
    probeIntervalMs: 30000,
    retryStrategy: {
      maxAttempts: 3,
      backoffMs: [5000, 10000, 20000],
      enabled: true
    },
    enabled: true,
    ...overrides
  });

  let node: DicomNode;

  beforeEach(() => {
    node = createMockNode();
  });

  describe('initial state', () => {
    it('should start with UNKNOWN status', () => {
      const stateMachine = new NodeStateMachine(node);
      expect(stateMachine.getCurrentStatus()).toBe(DicomNodeStatus.UNKNOWN);
    });

    it('should have zero consecutive failures initially', () => {
      const stateMachine = new NodeStateMachine(node);
      expect(stateMachine.getConsecutiveFailures()).toBe(0);
      expect(stateMachine.getConsecutiveSuccesses()).toBe(0);
    });
  });

  describe('probe() with debounce logic', () => {
    it('should stay UNKNOWN with single successful probe', () => {
      const stateMachine = new NodeStateMachine(node);
      stateMachine.probe(true, 50);
      expect(stateMachine.getCurrentStatus()).toBe(DicomNodeStatus.UNKNOWN);
    });

    it('should transition to UP after 3 consecutive successful probes', () => {
      const stateMachine = new NodeStateMachine(node, 3, 3);
      stateMachine.probe(true, 50);
      stateMachine.probe(true, 60);
      expect(stateMachine.getCurrentStatus()).toBe(DicomNodeStatus.UNKNOWN);

      stateMachine.probe(true, 70);
      expect(stateMachine.getCurrentStatus()).toBe(DicomNodeStatus.UP);
    });

    it('should transition to DEGRADED after first failure when status is UNKNOWN', () => {
      const stateMachine = new NodeStateMachine(node, 3, 3);
      // First failure - from UNKNOWN, any failure triggers DEGRADED per implementation
      stateMachine.probe(false, 0, 'Connection refused');
      expect(stateMachine.getCurrentStatus()).toBe(DicomNodeStatus.DEGRADED);

      // Second failure - still DEGRADED since below DOWN threshold
      stateMachine.probe(false, 0, 'Connection refused');
      expect(stateMachine.getCurrentStatus()).toBe(DicomNodeStatus.DEGRADED);

      // Third failure - crosses DOWN threshold
      stateMachine.probe(false, 0, 'Connection refused');
      expect(stateMachine.getCurrentStatus()).toBe(DicomNodeStatus.DOWN);
    });

    it('should transition to DEGRADED after partial failures before DOWN threshold', () => {
      const stateMachine = new NodeStateMachine(node, 3, 3);
      stateMachine.probe(true, 50);
      stateMachine.probe(false, 0, 'Timeout');
      expect(stateMachine.getCurrentStatus()).toBe(DicomNodeStatus.DEGRADED);
    });

    it('should recover from DOWN to UP after 3 consecutive successes', () => {
      const stateMachine = new NodeStateMachine(node, 3, 3);

      // First bring it DOWN
      stateMachine.probe(false, 0, 'Error');
      stateMachine.probe(false, 0, 'Error');
      stateMachine.probe(false, 0, 'Error');
      expect(stateMachine.getCurrentStatus()).toBe(DicomNodeStatus.DOWN);

      // Then recover with successful probes
      stateMachine.probe(true, 50);
      stateMachine.probe(true, 60);
      expect(stateMachine.getCurrentStatus()).toBe(DicomNodeStatus.DOWN); // Still DOWN until threshold

      stateMachine.probe(true, 70);
      expect(stateMachine.getCurrentStatus()).toBe(DicomNodeStatus.UP);
    });
  });

  describe('shouldRetry()', () => {
    it('should return true when node is DOWN and has retry attempts left', () => {
      const stateMachine = new NodeStateMachine(node, 3, 3);
      stateMachine.probe(false, 0, 'Error');
      stateMachine.probe(false, 0, 'Error');
      stateMachine.probe(false, 0, 'Error');
      expect(stateMachine.getCurrentStatus()).toBe(DicomNodeStatus.DOWN);
      expect(stateMachine.shouldRetry()).toBe(true);
    });

    it('should return false when node is UP', () => {
      const stateMachine = new NodeStateMachine(node, 3, 3);
      stateMachine.probe(true, 50);
      stateMachine.probe(true, 60);
      stateMachine.probe(true, 70);
      expect(stateMachine.getCurrentStatus()).toBe(DicomNodeStatus.UP);
      expect(stateMachine.shouldRetry()).toBe(false);
    });
  });

  describe('reset()', () => {
    it('should reset failure and success counters', () => {
      const stateMachine = new NodeStateMachine(node, 3, 3);
      stateMachine.probe(false, 0, 'Error');
      stateMachine.probe(false, 0, 'Error');
      stateMachine.reset();
      expect(stateMachine.getConsecutiveFailures()).toBe(0);
      expect(stateMachine.getConsecutiveSuccesses()).toBe(0);
    });
  });

  describe('history management', () => {
    it('should store probe results in history', () => {
      const stateMachine = new NodeStateMachine(node, 3, 3);
      stateMachine.probe(true, 50);
      stateMachine.probe(false, 0, 'Error');

      const history = stateMachine.getHistory(60);
      expect(history.length).toBe(2);
    });

    it('should limit history to 100 entries (ring buffer)', () => {
      const stateMachine = new NodeStateMachine(node, 3, 3);
      for (let i = 0; i < 105; i++) {
        stateMachine.probe(i % 2 === 0, 50);
      }

      const history = stateMachine.getHistory(999999);
      expect(history.length).toBe(100);
    });

    it('should filter history by time', () => {
      const stateMachine = new NodeStateMachine(node, 3, 3);
      stateMachine.probe(true, 50);
      stateMachine.probe(true, 60);

      // Get history for last 1000 seconds (should return all since they're recent)
      const recentHistory = stateMachine.getHistory(1000);
      expect(recentHistory.length).toBe(2);
    });
  });

  describe('getSummary()', () => {
    it('should return correct summary', () => {
      const stateMachine = new NodeStateMachine(node, 3, 3);
      stateMachine.probe(true, 50);
      stateMachine.probe(true, 60);
      stateMachine.probe(true, 70);

      const summary = stateMachine.getSummary();
      expect(summary.nodeId).toBe('test-node-1');
      expect(summary.status).toBe(DicomNodeStatus.UP);
      expect(summary.consecutiveSuccesses).toBe(3);
      expect(summary.consecutiveFailures).toBe(0);
    });
  });

  describe('isUp(), isDown(), isDegraded()', () => {
    it('should correctly identify UP status', () => {
      const stateMachine = new NodeStateMachine(node, 3, 3);
      stateMachine.probe(true, 50);
      stateMachine.probe(true, 60);
      stateMachine.probe(true, 70);
      expect(stateMachine.isUp()).toBe(true);
      expect(stateMachine.isDown()).toBe(false);
      expect(stateMachine.isDegraded()).toBe(false);
    });

    it('should correctly identify DOWN status', () => {
      const stateMachine = new NodeStateMachine(node, 3, 3);
      stateMachine.probe(false, 0, 'Error');
      stateMachine.probe(false, 0, 'Error');
      stateMachine.probe(false, 0, 'Error');
      expect(stateMachine.isUp()).toBe(false);
      expect(stateMachine.isDown()).toBe(true);
      expect(stateMachine.isDegraded()).toBe(false);
    });
  });

  describe('getSuccessRate()', () => {
    it('should return 1.0 when no history exists', () => {
      const stateMachine = new NodeStateMachine(node);
      expect(stateMachine.getSuccessRate()).toBe(1.0);
    });

    it('should calculate success rate correctly', () => {
      const stateMachine = new NodeStateMachine(node, 3, 3);
      stateMachine.probe(true, 50);
      stateMachine.probe(true, 60);
      stateMachine.probe(false, 0, 'Error');
      stateMachine.probe(true, 70);

      const successRate = stateMachine.getSuccessRate();
      expect(successRate).toBeCloseTo(0.75, 1);
    });
  });

  describe('getAverageLatency()', () => {
    it('should return 0 when no successful probes', () => {
      const stateMachine = new NodeStateMachine(node);
      expect(stateMachine.getAverageLatency()).toBe(0);
    });

    it('should calculate average latency correctly', () => {
      const stateMachine = new NodeStateMachine(node, 3, 3);
      stateMachine.probe(true, 100);
      stateMachine.probe(true, 200);

      const avgLatency = stateMachine.getAverageLatency();
      expect(avgLatency).toBe(150);
    });
  });

  describe('resetToUnknown()', () => {
    it('should reset status to UNKNOWN and clear counters', () => {
      const stateMachine = new NodeStateMachine(node, 3, 3);
      stateMachine.probe(true, 50);
      stateMachine.probe(true, 60);
      stateMachine.probe(true, 70);
      expect(stateMachine.getCurrentStatus()).toBe(DicomNodeStatus.UP);

      stateMachine.resetToUnknown();
      expect(stateMachine.getCurrentStatus()).toBe(DicomNodeStatus.UNKNOWN);
      expect(stateMachine.getConsecutiveFailures()).toBe(0);
      expect(stateMachine.getConsecutiveSuccesses()).toBe(0);
    });
  });
});