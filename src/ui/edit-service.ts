import {
  saveConfig,
  type ConfigDocument,
  type ConfigMutation,
} from "../config/store";
import type { ProcessManager } from "../process/manager";
export async function applyServiceChange(
  document: ConfigDocument,
  mutation: ConfigMutation,
  manager: ProcessManager,
): Promise<ConfigDocument> {
  const saved = await saveConfig(
    document,
    mutation,
    mutation.type === "remove"
      ? () => manager.stop(mutation.serviceId)
      : undefined,
  );
  manager.updateDefinitions(saved.config.services);
  return saved;
}
