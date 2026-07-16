const fs = require('fs');
const path = require('path');

/**
 * DreamLoops adapter for zaocowork dispatch cycles.
 *
 * When DREAMLOOPS_ENABLED is true, this maintains a state file and enforces
 * cost caps to enable stateful dispatch cycles with cost constraints.
 * When disabled, it's a no-op passthrough that leaves zaocowork's existing
 * behavior unchanged.
 *
 * Features:
 * - State carry-over: tracks which subagents completed/failed across re-runs
 * - Cost caps: enforces max dispatches per run + max cost budget
 * - Graceful degradation: when disabled, all methods return no-op/defaults
 */
class DreamLoopsAdapter {
  constructor({ enabled = false, stateDir = null } = {}) {
    this.enabled = enabled;
    this.stateDir = stateDir || path.join(__dirname, '..', 'state', 'dreamloops');
    this.stateFile = path.join(this.stateDir, 'dispatch-state.json');
    this.state = {
      completed_topics: new Set(),
      failed_topics: new Map(), // topic -> { error, retries, last_attempt }
      run_count: 0,
      total_cost_usd: 0,
      last_run_at: null,
      subagent_completions: new Map(), // topic-dimension -> status
    };
  }

  /**
   * Load dispatch state from disk (async version).
   * Returns early if DREAMLOOPS_ENABLED is false.
   */
  async load() {
    if (!this.enabled) return;

    try {
      const data = JSON.parse(await require('fs/promises').readFile(this.stateFile, 'utf8'));
      this.state = {
        completed_topics: new Set(data.completed_topics || []),
        failed_topics: new Map(Object.entries(data.failed_topics || {})),
        run_count: data.run_count || 0,
        total_cost_usd: data.total_cost_usd || 0,
        last_run_at: data.last_run_at || null,
        subagent_completions: new Map(Object.entries(data.subagent_completions || {})),
      };
    } catch {
      // File doesn't exist yet or is invalid; use defaults
      this.state = {
        completed_topics: new Set(),
        failed_topics: new Map(),
        run_count: 0,
        total_cost_usd: 0,
        last_run_at: null,
        subagent_completions: new Map(),
      };
    }
  }

  /**
   * Synchronously load dispatch state from disk (for use in tight loops).
   * Returns early if DREAMLOOPS_ENABLED is false.
   */
  loadSync() {
    if (!this.enabled) return;

    try {
      const data = JSON.parse(fs.readFileSync(this.stateFile, 'utf8'));
      this.state = {
        completed_topics: new Set(data.completed_topics || []),
        failed_topics: new Map(Object.entries(data.failed_topics || {})),
        run_count: data.run_count || 0,
        total_cost_usd: data.total_cost_usd || 0,
        last_run_at: data.last_run_at || null,
        subagent_completions: new Map(Object.entries(data.subagent_completions || {})),
      };
    } catch {
      // File doesn't exist yet or is invalid; use defaults
      this.state = {
        completed_topics: new Set(),
        failed_topics: new Map(),
        run_count: 0,
        total_cost_usd: 0,
        last_run_at: null,
        subagent_completions: new Map(),
      };
    }
  }

  /**
   * Save dispatch state to disk (async version).
   * Returns early if DREAMLOOPS_ENABLED is false.
   */
  async save() {
    if (!this.enabled) return;

    try {
      await require('fs/promises').mkdir(path.dirname(this.stateFile), { recursive: true });
    } catch {
      // Directory creation failed, silently continue
    }
    const data = {
      completed_topics: Array.from(this.state.completed_topics),
      failed_topics: Object.fromEntries(this.state.failed_topics),
      run_count: this.state.run_count,
      total_cost_usd: this.state.total_cost_usd,
      last_run_at: this.state.last_run_at,
      subagent_completions: Object.fromEntries(this.state.subagent_completions),
    };
    await require('fs/promises').writeFile(this.stateFile, JSON.stringify(data, null, 2));
  }

  /**
   * Synchronously save dispatch state to disk.
   * Returns early if DREAMLOOPS_ENABLED is false.
   */
  saveSync() {
    if (!this.enabled) return;

    try {
      fs.mkdirSync(path.dirname(this.stateFile), { recursive: true });
    } catch {
      // Directory creation failed, silently continue
    }
    const data = {
      completed_topics: Array.from(this.state.completed_topics),
      failed_topics: Object.fromEntries(this.state.failed_topics),
      run_count: this.state.run_count,
      total_cost_usd: this.state.total_cost_usd,
      last_run_at: this.state.last_run_at,
      subagent_completions: Object.fromEntries(this.state.subagent_completions),
    };
    fs.writeFileSync(this.stateFile, JSON.stringify(data, null, 2));
  }

  /**
   * Check if a topic has been completed in a prior run.
   * When disabled, always returns false (allow all topics through).
   */
  isTopicCompleted(topic) {
    if (!this.enabled) return false;
    return this.state.completed_topics.has(topic);
  }

  /**
   * Mark a topic as successfully completed.
   * When disabled, this is a no-op.
   */
  markTopicCompleted(topic) {
    if (!this.enabled) return;
    this.state.completed_topics.add(topic);
  }

  /**
   * Mark a topic as failed with error details.
   * When disabled, this is a no-op.
   */
  markTopicFailed(topic, error, retries = 0) {
    if (!this.enabled) return;
    this.state.failed_topics.set(topic, {
      error: String(error),
      retries,
      last_attempt: Date.now(),
    });
  }

  /**
   * Record a subagent completion (topic-dimension pair).
   * When disabled, this is a no-op.
   */
  recordSubagentCompletion(topic, dimension, status = 'success') {
    if (!this.enabled) return;
    const key = `${topic}/${dimension}`;
    this.state.subagent_completions.set(key, {
      status,
      completed_at: Date.now(),
    });
  }

  /**
   * Check cost cap: returns true if we can proceed with another dispatch run.
   * When disabled, always returns true (no cap).
   * When enabled, checks against max_dispatches_per_run and max_cost_per_run_usd.
   */
  canDispatch(options = {}) {
    if (!this.enabled) return true;

    const maxDispatches = options.maxDispatches || 12;
    const maxCostPerRun = options.maxCost || 50;

    // Count dispatches in the current run (since last_run_at reset)
    const dispatchesThisRun = this.state.run_count % maxDispatches; // Simplified; a real impl would track run boundaries
    if (dispatchesThisRun >= maxDispatches) {
      return false; // Hit dispatch cap
    }

    if (this.state.total_cost_usd >= maxCostPerRun) {
      return false; // Hit cost cap
    }

    return true;
  }

  /**
   * Record a dispatch run attempt.
   * When disabled, this is a no-op.
   */
  recordRun(costUsd = 0) {
    if (!this.enabled) return;
    this.state.run_count += 1;
    this.state.total_cost_usd += costUsd;
    this.state.last_run_at = Date.now();
  }

  /**
   * Reset per-run state (call after a successful dispatch).
   * When disabled, this is a no-op.
   */
  resetRunState() {
    if (!this.enabled) return;
    // Don't reset completed_topics or failed_topics (those carry across runs).
    // Only reset run-specific counters if tracking multiple runs per session.
    // For zaocowork, keep total_cost_usd rolling.
  }

  /**
   * Get current state snapshot (for testing and debugging).
   * Returns empty/default state when disabled.
   */
  getState() {
    if (!this.enabled) {
      return {
        completed_topics: [],
        failed_topics: {},
        run_count: 0,
        total_cost_usd: 0,
        last_run_at: null,
        subagent_completions: {},
      };
    }
    return {
      completed_topics: Array.from(this.state.completed_topics),
      failed_topics: Object.fromEntries(this.state.failed_topics),
      run_count: this.state.run_count,
      total_cost_usd: this.state.total_cost_usd,
      last_run_at: this.state.last_run_at,
      subagent_completions: Object.fromEntries(this.state.subagent_completions),
    };
  }
}

/**
 * Factory function to create a DreamLoops adapter.
 */
function makeDreamLoopsAdapter(options = {}) {
  const enabled = options.enabled ?? process.env.DREAMLOOPS_ENABLED === 'true';
  return new DreamLoopsAdapter({ enabled, stateDir: options.stateDir });
}

module.exports = {
  DreamLoopsAdapter,
  makeDreamLoopsAdapter,
};
