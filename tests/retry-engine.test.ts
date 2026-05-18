import { RetryEngine } from '../src/services/RetryEngine';

describe('RetryEngine', () => {
  let retryEngine: RetryEngine;

  beforeEach(() => {
    retryEngine = new RetryEngine();
  });

  afterEach(() => {
    retryEngine.clear();
  });

  describe('scheduleRetry()', () => {
    it('should add a retry task to the queue', () => {
      retryEngine.scheduleRetry('node-1', 3);
      expect(retryEngine.getQueueSize()).toBe(1);
      expect(retryEngine.hasTask('node-1')).toBe(true);
    });

    it('should not add duplicate tasks for same node', () => {
      retryEngine.scheduleRetry('node-1', 3);
      retryEngine.scheduleRetry('node-1', 3);
      expect(retryEngine.getQueueSize()).toBe(1);
    });

    it('should allow different nodes to have retry tasks', () => {
      retryEngine.scheduleRetry('node-1', 3);
      retryEngine.scheduleRetry('node-2', 3);
      expect(retryEngine.getQueueSize()).toBe(2);
    });
  });

  describe('cancelRetry()', () => {
    it('should remove a retry task from the queue', () => {
      retryEngine.scheduleRetry('node-1', 3);
      retryEngine.cancelRetry('node-1');
      expect(retryEngine.hasTask('node-1')).toBe(false);
      expect(retryEngine.getQueueSize()).toBe(0);
    });

    it('should do nothing when cancelling non-existent task', () => {
      retryEngine.cancelRetry('non-existent');
      expect(retryEngine.getQueueSize()).toBe(0);
    });
  });

  describe('processRetries()', () => {
    it('should return empty array when no tasks are due', () => {
      retryEngine.scheduleRetry('node-1', 3);
      const dueTasks = retryEngine.processRetries();
      expect(dueTasks.length).toBe(0);
    });
  });

  describe('onRetryResult() - retry success', () => {
    it('should cancel retry when successful', () => {
      retryEngine.scheduleRetry('node-1', 3);
      expect(retryEngine.hasTask('node-1')).toBe(true);

      retryEngine.onRetryResult('node-1', true);
      expect(retryEngine.hasTask('node-1')).toBe(false);
    });
  });

  describe('onRetryResult() - retry failure with exponential backoff', () => {
    it('should increase attempt count on failure', () => {
      retryEngine.scheduleRetry('node-1', 3);
      const taskBefore = retryEngine.getTask('node-1');
      expect(taskBefore?.attempt).toBe(1);

      retryEngine.onRetryResult('node-1', false);
      const taskAfter = retryEngine.getTask('node-1');
      expect(taskAfter?.attempt).toBe(2);
    });

    it('should remove task when max attempts exceeded', () => {
      retryEngine.scheduleRetry('node-1', 3); // max 3 attempts

      // First failure
      retryEngine.onRetryResult('node-1', false);
      expect(retryEngine.hasTask('node-1')).toBe(true);

      // Second failure
      retryEngine.onRetryResult('node-1', false);
      expect(retryEngine.hasTask('node-1')).toBe(true);

      // Third failure - exceeds max
      retryEngine.onRetryResult('node-1', false);
      expect(retryEngine.hasTask('node-1')).toBe(false);
    });
  });

  describe('getNextRetryDelay()', () => {
    it('should return -1 when queue is empty', () => {
      expect(retryEngine.getNextRetryDelay()).toBe(-1);
    });

    it('should return positive delay when tasks are pending', () => {
      retryEngine.scheduleRetry('node-1', 3);
      const delay = retryEngine.getNextRetryDelay();
      expect(delay).toBeGreaterThan(0);
      expect(delay).toBeLessThanOrEqual(5000); // First backoff is 5s
    });
  });

  describe('getQueue()', () => {
    it('should return a copy of the queue', () => {
      retryEngine.scheduleRetry('node-1', 3);
      retryEngine.scheduleRetry('node-2', 3);

      const queue = retryEngine.getQueue();
      expect(queue.size).toBe(2);
      expect(queue.has('node-1')).toBe(true);
      expect(queue.has('node-2')).toBe(true);
    });

    it('should not reflect changes to the returned queue', () => {
      retryEngine.scheduleRetry('node-1', 3);
      const queue = retryEngine.getQueue();
      queue.delete('node-1');
      expect(retryEngine.hasTask('node-1')).toBe(true);
    });
  });

  describe('getTask()', () => {
    it('should return the task for a node', () => {
      retryEngine.scheduleRetry('node-1', 3);
      const task = retryEngine.getTask('node-1');
      expect(task?.nodeId).toBe('node-1');
      expect(task?.attempt).toBe(1);
      expect(task?.maxAttempts).toBe(3);
    });

    it('should return undefined for non-existent node', () => {
      const task = retryEngine.getTask('non-existent');
      expect(task).toBeUndefined();
    });
  });

  describe('clear()', () => {
    it('should remove all tasks from the queue', () => {
      retryEngine.scheduleRetry('node-1', 3);
      retryEngine.scheduleRetry('node-2', 3);
      expect(retryEngine.getQueueSize()).toBe(2);

      retryEngine.clear();
      expect(retryEngine.getQueueSize()).toBe(0);
    });
  });

  describe('event listeners', () => {
    it('should call listener when event is emitted', () => {
      const listener = jest.fn();
      retryEngine.onEvent(listener);

      retryEngine.scheduleRetry('node-1', 3);

      expect(listener).toHaveBeenCalledWith(
        expect.objectContaining({
          type: 'scheduled',
          task: expect.objectContaining({ nodeId: 'node-1' })
        })
      );
    });

    it('should call listener on task cancellation', () => {
      const listener = jest.fn();
      retryEngine.onEvent(listener);

      retryEngine.scheduleRetry('node-1', 3);
      retryEngine.cancelRetry('node-1');

      expect(listener).toHaveBeenCalledWith(
        expect.objectContaining({
          type: 'cancelled'
        })
      );
    });

    it('should call listener when max attempts exhausted', () => {
      const listener = jest.fn();
      retryEngine.onEvent(listener);

      retryEngine.scheduleRetry('node-1', 3);
      retryEngine.onRetryResult('node-1', false);
      retryEngine.onRetryResult('node-1', false);
      retryEngine.onRetryResult('node-1', false);

      expect(listener).toHaveBeenCalledWith(
        expect.objectContaining({
          type: 'exhausted'
        })
      );
    });
  });

  describe('getSummary()', () => {
    it('should return correct summary', () => {
      retryEngine.scheduleRetry('node-1', 3);
      retryEngine.scheduleRetry('node-2', 3);

      const summary = retryEngine.getSummary();
      expect(summary.pendingCount).toBe(2);
      expect(summary.nodeIds).toContain('node-1');
      expect(summary.nodeIds).toContain('node-2');
      expect(summary.nextRetryIn).toBeGreaterThan(0);
    });
  });

  describe('offEvent()', () => {
    it('should remove listener when offEvent is called', () => {
      const listener = jest.fn();
      retryEngine.onEvent(listener);
      retryEngine.offEvent(listener);

      retryEngine.scheduleRetry('node-1', 3);
      expect(listener).not.toHaveBeenCalled();
    });
  });
});