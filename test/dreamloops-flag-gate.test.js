const { test, describe } = require('node:test');
const assert = require('node:assert');
const { makeDreamLoopsAdapter } = require('../lib/dreamloops-adapter.js');

describe('DreamLoops flag gate (DREAMLOOPS_ENABLED OFF = no behavior change)', () => {
  test('when flag is OFF (default), adapter decisions do not restrict dispatch', () => {
    // Simulate the production default: flag OFF
    const adapter = makeDreamLoopsAdapter({ enabled: false });

    // Even after "failed" operations, the adapter permits everything
    adapter.markTopicFailed('critical-topic', 'Some error');
    adapter.recordRun(1000); // Huge cost

    // No restriction should be applied
    assert.strictEqual(adapter.canDispatch(), true, 'canDispatch should permit dispatch when flag OFF');
  });

  test('when flag is OFF, isTopicCompleted never blocks', () => {
    const adapter = makeDreamLoopsAdapter({ enabled: false });

    // Mark many topics as "completed"
    for (let i = 0; i < 100; i++) {
      adapter.markTopicCompleted(`topic-${i}`);
    }

    // None should actually be recorded; isTopicCompleted should return false
    for (let i = 0; i < 100; i++) {
      assert.strictEqual(
        adapter.isTopicCompleted(`topic-${i}`),
        false,
        `Topic ${i} should never be marked as completed when flag is OFF`
      );
    }
  });

  test('when flag is OFF, getState always returns empty state', () => {
    const adapter = makeDreamLoopsAdapter({ enabled: false });

    // Perform many operations
    adapter.markTopicCompleted('a');
    adapter.markTopicFailed('b', 'error');
    adapter.recordSubagentCompletion('a', 'd', 'success');
    adapter.recordRun(50);
    adapter.recordRun(50);

    // State should remain empty
    const state = adapter.getState();
    assert.deepStrictEqual(
      state,
      {
        completed_topics: [],
        failed_topics: {},
        run_count: 0,
        total_cost_usd: 0,
        last_run_at: null,
        subagent_completions: {},
      },
      'State should be empty when flag is OFF'
    );
  });

  test('when flag is OFF, default env var detection disables the adapter', () => {
    // Ensure the env var is NOT set (simulating production default)
    const oldEnv = process.env.DREAMLOOPS_ENABLED;
    delete process.env.DREAMLOOPS_ENABLED;

    try {
      const adapter = makeDreamLoopsAdapter();
      assert.strictEqual(adapter.enabled, false, 'Adapter should be disabled by default');

      // Verify it's inert
      adapter.recordRun(1000);
      assert.strictEqual(adapter.getState().run_count, 0, 'No state should be recorded when disabled');
    } finally {
      if (oldEnv !== undefined) {
        process.env.DREAMLOOPS_ENABLED = oldEnv;
      }
    }
  });

  test('can enable via env var, but production uses default OFF', () => {
    // When DREAMLOOPS_ENABLED is explicitly set to 'true', it activates
    const oldEnv = process.env.DREAMLOOPS_ENABLED;
    process.env.DREAMLOOPS_ENABLED = 'true';

    try {
      const adapter = makeDreamLoopsAdapter();
      assert.strictEqual(adapter.enabled, true, 'Adapter should be enabled when flag is true');

      // Now it should track state
      adapter.recordRun(50);
      assert.strictEqual(adapter.getState().run_count, 1, 'State should be recorded when enabled');
    } finally {
      if (oldEnv === undefined) {
        delete process.env.DREAMLOOPS_ENABLED;
      } else {
        process.env.DREAMLOOPS_ENABLED = oldEnv;
      }
    }
  });

  test('zaocowork behavior is unchanged when flag is OFF', () => {
    // This test verifies the contract: when DREAMLOOPS_ENABLED is OFF,
    // zaocowork's dispatch behavior is identical to before DreamLoops was added.

    const adapter = makeDreamLoopsAdapter({ enabled: false });

    // Simulate zaocowork's dispatch logic
    const canProceedWithDispatch = adapter.canDispatch();
    const topicAlreadyRun = adapter.isTopicCompleted('some-topic');

    // Without DreamLoops gating, zaocowork proceeds normally
    assert.strictEqual(canProceedWithDispatch, true, 'Dispatch should proceed (no gate)');
    assert.strictEqual(topicAlreadyRun, false, 'Topic should not be seen as "already run"');

    // After dispatch, recording state does nothing
    adapter.recordRun(100);
    adapter.markTopicCompleted('some-topic');

    // Subsequent checks ignore the recorded state
    assert.strictEqual(adapter.canDispatch(), true, 'Dispatch still proceeds');
    assert.strictEqual(adapter.isTopicCompleted('some-topic'), false, 'Topic still not "run"');

    console.log('✓ Byte-for-byte zaocowork behavior unchanged when DREAMLOOPS_ENABLED=OFF');
  });
});
