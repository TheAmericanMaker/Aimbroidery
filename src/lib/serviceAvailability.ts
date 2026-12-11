/**
 * Hosted-service availability helper.
 *
 * Determines whether a Huginn-operated hosted service is available based
 * on explicit configuration / auth inputs. Empty configuration always
 * reports unavailable.
 *
 * Local features are unrestricted and do not use this helper.
 */

export type HostedServiceId =
  | "hostedAi"
  | "hostedBackup"
  | "hostedCustomerPortal"
  | "hostedQuickBooks"
  | "managedSync";

export interface ServiceAvailabilityConfig {
  /** Explicitly-enabled hosted service IDs. Absent or empty = none available. */
  enabled?: HostedServiceId[];
}

export function isHostedServiceAvailable(
  service: HostedServiceId,
  config: ServiceAvailabilityConfig
): boolean {
  return config.enabled?.includes(service) ?? false;
}
