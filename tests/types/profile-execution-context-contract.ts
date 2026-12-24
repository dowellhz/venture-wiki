import { createProfileExecutionRequest } from "../../shared/profile-execution-context.js";
import { assertCheckpointPersisted } from "../../shared/pipeline-checkpoint-contract.js";

function verifyContracts(signal: AbortSignal) {
  createProfileExecutionRequest({ sources: [], context: { signal, taskId: "task", actor: "worker" } });
  assertCheckpointPersisted({ ok: false, conflict: true });
  // @ts-expect-error A string success flag must not masquerade as a storage acknowledgement.
  assertCheckpointPersisted({ ok: "false" });
  // @ts-expect-error Execution metadata in meta silently lost the cancellation signal before this contract.
  createProfileExecutionRequest({ sources: [], meta: { signal } });
  // @ts-expect-error Model transport cancellation must use an actual AbortSignal.
  createProfileExecutionRequest({ context: { signal: "cancel" } });
  // @ts-expect-error Progress persistence must be asynchronous so callers can await storage acknowledgement.
  createProfileExecutionRequest({ context: { profileProgress: { restore: () => null, save: () => false } } });
}
void verifyContracts;
