import { useEffect, useId, useRef } from 'react';
import { flushSync } from 'react-dom';
import { readHashcodCommandOwner } from './hashcod-command.js';
import { getPane, getPanes } from './hatch-pane-registry.js';
import { describeDraft, describeWorkspace, readWorkspaceBlock } from './command-workspace-data.js';

const fail = error => ({ ok: false, error });

// The page bridge dispatches only fixed tools; this controller exists only while the pane is mounted.
export default function useCommandAgent(options) {
  const id = useId(), latest = useRef(null), version = useRef({ key: null, value: 0 });
  const key = JSON.stringify([options.source, options.language, options.languages]);
  if (version.current.key !== key) version.current = { key, value: version.current.value + 1 };
  latest.current = { ...options, revision: `${id}-${version.current.value}` };
  const owner = useRef(undefined), locked = useRef(false), used = useRef(null);

  useEffect(() => {
    const lifetime = new AbortController(), requests = new Set();
    // Bind ownership when the UI opens, before any agent call or human source-read grant.
    const initialOwner = readHashcodCommandOwner({ signal: lifetime.signal }).then(value => {
      if (!lifetime.signal.aborted) owner.current = value;
    }).catch(() => { if (!lifetime.signal.aborted) invalidate(); });
    function invalidate() {
      locked.current = true; latest.current.setCodeAccess(false);
      if (latest.current.getRunning()?.actor === 'ai') latest.current.cancel();
    }
    function pause() {
      if (!window.HashcodWebMCP?.status().paused) return;
      for (const request of requests) request.abort();
      if (latest.current.getRunning()?.actor === 'ai') latest.current.cancel();
    }
    async function handle(name, args, allowed) {
      if (locked.current || lifetime.signal.aborted) return fail('command_session_changed_reopen');
      const request = new AbortController(); requests.add(request);
      const before = latest.current.revision;
      try {
        await initialOwner;
        if (locked.current || lifetime.signal.aborted || request.signal.aborted) return fail('command_session_changed_reopen');
        const next = await readHashcodCommandOwner({ signal: request.signal });
        if (owner.current !== undefined && owner.current !== next) { invalidate(); return fail('command_session_changed_reopen'); }
        owner.current = next;
        const current = latest.current;
        if (request.signal.aborted || lifetime.signal.aborted || window.HashcodWebMCP?.status().paused) return fail('paused_or_closed');
        if (typeof allowed !== 'function' || !allowed()) return fail('command_unavailable_or_modal_blocked');
        if (before !== current.revision && name !== 'hashcod_command_cancel') return fail('command_draft_changed');
        if (name === 'hashcod_command_inspect') {
          const plan = describeDraft(current.source, current.language, current.languages);
          const record = current.history[0], running = current.getRunning();
          const confirmation = Boolean(document.querySelector('[data-hashcod-command-confirmation]'));
          const result = { ok: true, schema: 'hashcod.command.workspace.v1', revision: current.revision, plan,
            codeAccess: current.codeAccess, blocks: describeWorkspace(getPanes()),
            job: running ? { id: running.id, state: confirmation ? 'awaiting_confirmation' : 'running', actor: running.actor } : record ? { id: record.id, state: record.state, title: record.title, lines: record.lines.slice(0, 40) } : null,
            untrustedContent: true };
          if (args.language !== undefined) {
            if (!current.codeAccess) return fail('command_code_read_disabled');
            const pane = getPane(args.language);
            if (!pane) return fail('command_block_unavailable');
            if (pane.ready === false) return fail('command_block_loading');
            try { result.block = { id: pane.id, ...readWorkspaceBlock(pane, args.offset, args.limit) }; }
            catch { return fail('invalid_chunk'); }
          }
          return result;
        }
        if (name === 'hashcod_command_cancel') { current.cancel(); return { ok: true, cancelled: true }; }
        if (current.getRunning()) return fail('command_busy');
        if (name === 'hashcod_command_prepare') {
          const plan = describeDraft(args.source);
          if (!plan.valid) return { ok: false, error: 'invalid_command', plan };
          // An explicit new preparation renews a consumed revision, even for identical source.
          version.current = { ...version.current, value: version.current.value + 1 };
          flushSync(() => current.change(args.source, false));
          await new Promise(resolve => requestAnimationFrame(resolve));
          if (request.signal.aborted || lifetime.signal.aborted || window.HashcodWebMCP?.status().paused) return fail('paused_or_closed');
          if (!allowed()) return fail('command_unavailable_or_modal_blocked');
          if (latest.current.source !== args.source) return fail('command_draft_changed');
          return { ok: true, state: 'prepared', revision: latest.current.revision, plan: describeDraft(args.source), untrustedContent: true };
        }
        if (name === 'hashcod_command_execute') {
          if (args.revision !== current.revision || used.current === args.revision) return fail('command_stale_revision');
          if (!current.canExecute) return fail('command_not_ready');
          used.current = args.revision;
          // Do not await React overwrite confirmation: the agent can inspect, click or cancel it next.
          void current.execute(undefined, 'ai');
          return { ok: true, accepted: true, jobId: current.getRunning()?.id, state: 'running' };
        }
        return fail('invalid_tool_or_arguments');
      } catch (error) {
        if (request.signal.aborted || lifetime.signal.aborted) return fail('paused_or_closed');
        invalidate();
        return fail(error.code === 'SESSION' ? 'command_session_required' : 'command_identity_unavailable');
      } finally { requests.delete(request); }
    }
    function receive(event) {
      if (typeof event.detail?.respond !== 'function') return;
      event.detail.respond(handle(event.detail.name, event.detail.args, event.detail.allowed));
    }
    window.addEventListener('hashcod:command-agent', receive);
    window.addEventListener('hashcod:webmcp-status', pause);
    return () => {
      lifetime.abort(); for (const request of requests) request.abort();
      window.removeEventListener('hashcod:command-agent', receive);
      window.removeEventListener('hashcod:webmcp-status', pause);
    };
  }, []);
}
