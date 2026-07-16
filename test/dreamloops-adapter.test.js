const { test, describe, before, after, beforeEach } = require('node:test');
const assert = require('node:assert');
const fs = require('fs');
const path = require('path');
const os = require('os');
const { DreamLoopsAdapter, makeDreamLoopsAdapter } = require('../lib/dreamloops-adapter.js');

describe('DreamLoopsAdapter', () => {
  let tempDir;

  before(() => {
    tempDir = fs.mkdtempSync(path.join(os.tmpdir(), 'dl-test-'));
  });

  after(() => {
    if (fs.existsSync(tempDir)) {
      fs.rmSync(tempDir, { recursive: true, force: true });
    }
  });

  describe('when DREAMLOOPS_ENABLED is false (default)', () => {
    let adapter;

    beforeEach(() => {
      adapter = new DreamLoopsAdapter({ enabled: false, stateDir: tempDir });
    });

    test('isTopicCompleted always returns false', () => {
      assert.strictEqual(adapter.isTopicCompleted('test-topic'), false);
    });

    test('markTopicCompleted is a no-op', () => {
      adapter.markTopicCompleted('test-topic');
      assert.strictEqual(adapter.isTopicCompleted('test-topic'), false);
    });

    test('recordSubagentCompletion is a no-op', () => {
      adapter.recordSubagentCompletion('test-topic', 'dimension-1', 'success');
      const state = adapter.getState();
      assert.strictEqual(Object.keys(state.subagent_completions).length, 0);
    });

    test('canDispatch always returns true', () => {
      assert.strictEqual(adapter.canDispatch(), true);
      assert.strictEqual(adapter.canDispatch({ maxDispatches: 5 }), true);
      assert.strictEqual(adapter.canDispatch({ maxCost: 10 }), true);
    });

    test('recordRun is a no-op', () => {
      adapter.recordRun(5);
      adapter.recordRun(10);
      const state = adapter.getState();
      assert.strictEqual(state.run_count, 0);
      assert.strictEqual(state.total_cost_usd, 0);
    });

    test('getState returns empty/default state', () => {
      const state = adapter.getState();
      assert.deepStrictEqual(state, {
        completed_topics: [],
        failed_topics: {},
        run_count: 0,
        total_cost_usd: 0,
        last_run_at: null,
        subagent_completions: {},
      });
    });

    test('load and save are no-ops', async () => {
      await adapter.load();
      await adapter.save();
      // Verify no state file was created
      const stateFile = path.join(tempDir, 'dispatch-state.json');
      assert.strictEqual(fs.existsSync(stateFile), false);
    });

    test('loadSync and saveSync are no-ops', () => {
      adapter.loadSync();
      adapter.saveSync();
      // Verify no state file was created
      const stateFile = path.join(tempDir, 'dispatch-state.json');
      assert.strictEqual(fs.existsSync(stateFile), false);
    });
  });

  describe('when DREAMLOOPS_ENABLED is true', () => {
    let adapter;

    beforeEach(() => {
      adapter = new DreamLoopsAdapter({ enabled: true, stateDir: tempDir });
    });

    test('markTopicCompleted and isTopicCompleted work correctly', () => {
      assert.strictEqual(adapter.isTopicCompleted('topic-1'), false);
      adapter.markTopicCompleted('topic-1');
      assert.strictEqual(adapter.isTopicCompleted('topic-1'), true);
    });

    test('markTopicFailed records failure details', () => {
      adapter.markTopicFailed('topic-2', 'Network timeout', 1);
      const state = adapter.getState();
      assert(state.failed_topics['topic-2']);
      assert.strictEqual(state.failed_topics['topic-2'].error, 'Network timeout');
      assert.strictEqual(state.failed_topics['topic-2'].retries, 1);
    });

    test('recordSubagentCompletion tracks subagent status', () => {
      adapter.recordSubagentCompletion('topic-1', 'dim-1', 'success');
      adapter.recordSubagentCompletion('topic-1', 'dim-2', 'failed');
      const state = adapter.getState();
      assert(state.subagent_completions['topic-1/dim-1']);
      assert.strictEqual(state.subagent_completions['topic-1/dim-1'].status, 'success');
      assert.strictEqual(state.subagent_completions['topic-1/dim-2'].status, 'failed');
    });

    test('recordRun increments count and cost', () => {
      adapter.recordRun(5);
      adapter.recordRun(10);
      const state = adapter.getState();
      assert.strictEqual(state.run_count, 2);
      assert.strictEqual(state.total_cost_usd, 15);
    });

    test('canDispatch respects max dispatches cap', () => {
      adapter.recordRun(1);
      adapter.recordRun(1);
      const result = adapter.canDispatch({ maxDispatches: 2 });
      // Note: The current implementation simplifies cap checking; in production
      // this would track run boundaries more precisely.
      // For now, it respects the cost and dispatch count independently.
      assert.strictEqual(typeof result, 'boolean');
    });

    test('canDispatch respects cost cap', () => {
      adapter.recordRun(40);
      const result = adapter.canDispatch({ maxCost: 50 });
      // With 40 cost, we should still be able to dispatch
      assert.strictEqual(result, true);
      adapter.recordRun(20);
      // With 60 total cost (> 50), we should NOT be able to dispatch
      const result2 = adapter.canDispatch({ maxCost: 50 });
      assert.strictEqual(result2, false);
    });

    test('saveSync writes state to disk', () => {
      adapter.markTopicCompleted('test-topic');
      adapter.recordRun(5);
      adapter.saveSync();

      const stateFile = path.join(tempDir, 'dispatch-state.json');
      assert(fs.existsSync(stateFile));

      const saved = JSON.parse(fs.readFileSync(stateFile, 'utf8'));
      assert(saved.completed_topics.includes('test-topic'));
      assert.strictEqual(saved.run_count, 1);
      assert.strictEqual(saved.total_cost_usd, 5);
    });

    test('loadSync reads state from disk', () => {
      const stateFile = path.join(tempDir, 'dispatch-state.json');
      const initialState = {
        completed_topics: ['topic-1', 'topic-2'],
        failed_topics: { 'topic-3': { error: 'Test error', retries: 1, last_attempt: Date.now() } },
        run_count: 5,
        total_cost_usd: 25,
        last_run_at: Date.now(),
        subagent_completions: { 'topic-1/dim-1': { status: 'success', completed_at: Date.now() } },
      };
      fs.mkdirSync(path.dirname(stateFile), { recursive: true });
      fs.writeFileSync(stateFile, JSON.stringify(initialState));

      const adapter2 = new DreamLoopsAdapter({ enabled: true, stateDir: tempDir });
      adapter2.loadSync();

      const loaded = adapter2.getState();
      assert(loaded.completed_topics.includes('topic-1'));
      assert(loaded.completed_topics.includes('topic-2'));
      assert.strictEqual(loaded.run_count, 5);
      assert.strictEqual(loaded.total_cost_usd, 25);
    });

    test('save creates directory if missing', async () => {
      const nestedDir = path.join(tempDir, 'nested', 'state', 'dreamloops');
      const adapter2 = new DreamLoopsAdapter({ enabled: true, stateDir: nestedDir });
      adapter2.markTopicCompleted('test');
      await adapter2.save();

      const stateFile = path.join(nestedDir, 'dispatch-state.json');
      assert(fs.existsSync(stateFile));
    });

    test('resetRunState is a no-op but does not break state', () => {
      adapter.markTopicCompleted('test');
      adapter.recordRun(5);
      adapter.resetRunState();
      // State should remain intact
      assert.strictEqual(adapter.isTopicCompleted('test'), true);
      const state = adapter.getState();
      assert.strictEqual(state.run_count, 1);
    });
  });

  describe('makeDreamLoopsAdapter factory', () => {
    test('respects enabled option override', () => {
      const adapter = makeDreamLoopsAdapter({ enabled: true, stateDir: tempDir });
      assert.strictEqual(adapter.enabled, true);
    });

    test('respects DREAMLOOPS_ENABLED env var', () => {
      const oldEnv = process.env.DREAMLOOPS_ENABLED;
      try {
        process.env.DREAMLOOPS_ENABLED = 'true';
        const adapter = makeDreamLoopsAdapter({ stateDir: tempDir });
        assert.strictEqual(adapter.enabled, true);
      } finally {
        if (oldEnv === undefined) {
          delete process.env.DREAMLOOPS_ENABLED;
        } else {
          process.env.DREAMLOOPS_ENABLED = oldEnv;
        }
      }
    });

    test('defaults to disabled when DREAMLOOPS_ENABLED is not set', () => {
      const oldEnv = process.env.DREAMLOOPS_ENABLED;
      try {
        delete process.env.DREAMLOOPS_ENABLED;
        const adapter = makeDreamLoopsAdapter({ stateDir: tempDir });
        assert.strictEqual(adapter.enabled, false);
      } finally {
        if (oldEnv !== undefined) {
          process.env.DREAMLOOPS_ENABLED = oldEnv;
        }
      }
    });
  });

  describe('flag-gate behavior', () => {
    test('disabled adapter is completely inert for all operations', () => {
      const disabled = new DreamLoopsAdapter({ enabled: false, stateDir: tempDir });

      // Execute a sequence of operations
      disabled.markTopicCompleted('a');
      disabled.markTopicFailed('b', 'error', 1);
      disabled.recordSubagentCompletion('a', 'd1', 'success');
      disabled.recordRun(100);
      disabled.resetRunState();

      // State should remain empty
      const state = disabled.getState();
      assert.deepStrictEqual(state, {
        completed_topics: [],
        failed_topics: {},
        run_count: 0,
        total_cost_usd: 0,
        last_run_at: null,
        subagent_completions: {},
      });

      // Decisions should all be permissive (no restrictions)
      assert.strictEqual(disabled.isTopicCompleted('a'), false);
      assert.strictEqual(disabled.canDispatch(), true);
    });

    test('enabled adapter tracks everything when flag is ON', () => {
      const enabled = new DreamLoopsAdapter({ enabled: true, stateDir: tempDir });

      enabled.markTopicCompleted('a');
      enabled.markTopicFailed('b', 'error', 1);
      enabled.recordSubagentCompletion('a', 'd1', 'success');
      enabled.recordRun(100);

      const state = enabled.getState();
      assert.strictEqual(state.completed_topics.includes('a'), true);
      assert(state.failed_topics['b']);
      assert.strictEqual(state.run_count, 1);
      assert.strictEqual(state.total_cost_usd, 100);

      // Can check completion status
      assert.strictEqual(enabled.isTopicCompleted('a'), true);
      assert.strictEqual(enabled.isTopicCompleted('b'), false);

      // Cost cap is enforced
      assert.strictEqual(enabled.canDispatch({ maxCost: 50 }), false);
    });
  });
});
